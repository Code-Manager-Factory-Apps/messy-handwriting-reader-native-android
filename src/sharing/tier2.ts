/** Scoped, transcript-only Tier 2 replication over an injected authenticated peer port. */

export interface SharedRecord<T = unknown> { id: string; updatedAt: string; data: T }
export interface PortableBundle<T = unknown> { schemaVersion: number; appId: string; exportedAt: string; records: SharedRecord<T>[] }
export interface StorageAdapter<T = unknown> {
  readonly tier: number;
  list(): Promise<SharedRecord<T>[]>;
  get(id: string): Promise<SharedRecord<T> | null>;
  upsert(id: string, data: T): Promise<SharedRecord<T>>;
  remove(id: string): Promise<boolean>;
  subscribe(listener: (records: SharedRecord<T>[]) => void): () => void;
  exportBundle(): Promise<PortableBundle<T>>;
  importBundle(bundle: PortableBundle<T>, mode?: "merge" | "replace"): Promise<number>;
}

export type ShareScope = { kind: "document"; id: string } | { kind: "collection"; id: string };
export interface SharingGrant { id: string; peerId: string; scope: ShareScope; grantedAt: string; revokedAt?: string }
export interface ReplicatedChange<T = unknown> {
  protocol: "mhr-share"; version: 1; appId: string; grantId: string; changeId: string; origin: string;
  clock: number; recordId: string; deleted: boolean; record?: SharedRecord<T>; parents: string[];
}
export type PeerMessage<T = unknown> =
  | { type: "changes"; grantId: string; changes: ReplicatedChange<T>[] }
  | { type: "sync-request"; grantId: string; known: string[] }
  | { type: "revoke"; grantId: string; scope: ShareScope };
export interface PeerPort<T = unknown> {
  send(peerId: string, message: PeerMessage<T>): Promise<void>;
  subscribe(listener: (peerId: string, message: PeerMessage<T>) => void): () => void;
}
export interface SharingOptions<T> {
  appId: string;
  deviceId: string;
  local: StorageAdapter<T>;
  peer: PeerPort<unknown>;
  /** Optional project-specific scope resolver. Collection records use data.collectionId(s) by default. */
  collectionIds?: (record: SharedRecord<T>) => string[];
  /** Optional transcript projection. The default recursively excludes media and local-only fields. */
  project?: (record: SharedRecord<T>) => unknown;
  maxParticipants?: number;
}

const MEDIA_KEY = /(?:photo|image|blob|binary|bytes|thumbnail|sourcepath|filepath|localuri|assetpath|attachment)/i;
const LOCAL_KEY = /^(?:local|device|filesystem|native)Path$/i;
function safeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeValue);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (MEDIA_KEY.test(key) || LOCAL_KEY.test(key)) continue;
      result[key] = safeValue(child);
    }
    return result;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) return undefined;
  return value;
}

function compareChange(a: ReplicatedChange, b: ReplicatedChange): number {
  return a.clock - b.clock || a.origin.localeCompare(b.origin) || a.changeId.localeCompare(b.changeId);
}
function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Decorates local storage. Only records in an active grant can enter a peer message. */
export class ScopedTier2Adapter<T = unknown> {
  readonly tier = 2 as const;
  private readonly grants = new Map<string, SharingGrant>();
  private readonly changes = new Map<string, ReplicatedChange>();
  private readonly winners = new Map<string, string>();
  private readonly conflicts = new Map<string, ReplicatedChange[]>();
  private clock = 0;
  private applyingRemote = false;
  private stopped = false;
  private readonly stopLocal: () => void;
  private readonly stopPeer: () => void;
  private readonly maxParticipants: number;

  constructor(private readonly options: SharingOptions<T>) {
    this.maxParticipants = options.maxParticipants ?? 30;
    this.stopLocal = options.local.subscribe(rows => { if (!this.applyingRemote) void this.captureLocal(rows); });
    this.stopPeer = options.peer.subscribe((peerId, message) => { void this.receive(peerId, message); });
  }

  async list() { return this.options.local.list(); }
  async get(id: string) { return this.options.local.get(id); }
  async upsert(id: string, data: T) { return this.options.local.upsert(id, data); }
  async remove(id: string) { return this.options.local.remove(id); }
  subscribe(listener: (rows: SharedRecord<T>[]) => void) { return this.options.local.subscribe(listener); }
  async exportBundle() { return this.options.local.exportBundle(); }
  async importBundle(bundle: PortableBundle<T>, mode?: "merge" | "replace") { return this.options.local.importBundle(bundle, mode); }

  getGrants(): SharingGrant[] { return [...this.grants.values()].map(g => ({ ...g, scope: { ...g.scope } })); }
  /** Called only after the receiving user accepts the peer's displayed scope prompt. */
  acceptGrant(grant: SharingGrant, peerId: string): void {
    this.assertRunning();
    if (!grant.id || !peerId.trim() || grant.revokedAt || !grant.scope?.id) throw new Error("Invalid incoming grant");
    this.grants.set(grant.id, { ...grant, peerId, scope: { ...grant.scope } });
  }
  getConflicts(recordId?: string): ReplicatedChange<T>[] {
    return (recordId ? this.conflicts.get(recordId) ?? [] : [...this.conflicts.values()].flat()) as ReplicatedChange<T>[];
  }
  /** Restore either preserved branch as the current local version. */
  async restoreConflict(recordId: string, changeId: string): Promise<SharedRecord<T>> {
    const change = (this.conflicts.get(recordId) ?? []).find(item => item.changeId === changeId);
    if (!change?.record) throw new Error("Conflict version is unavailable");
    return this.options.local.upsert(recordId, change.record.data as T);
  }
  getChanges(): ReplicatedChange<T>[] { return [...this.changes.values()] as ReplicatedChange<T>[]; }

  async grant(peerId: string, scope: ShareScope): Promise<SharingGrant> {
    this.assertRunning();
    if (!peerId.trim() || !scope.id.trim()) throw new Error("Peer and scope identifiers are required");
    const peers = new Set([...this.grants.values()].filter(g => !g.revokedAt).map(g => g.peerId));
    peers.add(peerId);
    if (peers.size + 1 > this.maxParticipants) throw new Error(`Sharing is limited to ${this.maxParticipants} participants`);
    const grant: SharingGrant = { id: randomId(), peerId, scope: { ...scope }, grantedAt: new Date().toISOString() };
    this.grants.set(grant.id, grant);
    const initial: ReplicatedChange<T>[] = [];
    for (const record of await this.options.local.list()) if (this.matches(record, scope)) initial.push(this.makeChange(record, grant.id, []));
    await this.sendChanges(grant, initial);
    return grant;
  }

  async revoke(grantId: string): Promise<boolean> {
    const grant = this.grants.get(grantId);
    if (!grant || grant.revokedAt) return false;
    grant.revokedAt = new Date().toISOString();
    await this.options.peer.send(grant.peerId, { type: "revoke", grantId, scope: grant.scope });
    return true;
  }
  async unpair(peerId: string): Promise<number> {
    let revoked = 0;
    for (const grant of this.grants.values()) if (grant.peerId === peerId && !grant.revokedAt) {
      if (await this.revoke(grant.id)) revoked++;
    }
    return revoked;
  }

  /** Re-exchange the selected current records after a peer reconnects. */
  async reconnect(peerId: string): Promise<void> {
    this.assertRunning();
    for (const grant of this.grants.values()) if (grant.peerId === peerId && !grant.revokedAt) {
      const current: ReplicatedChange<T>[] = [];
      for (const record of await this.options.local.list()) if (this.matches(record, grant.scope)) current.push(this.makeChange(record, grant.id, []));
      await this.sendChanges(grant, current);
    }
  }

  destroy(): void { if (this.stopped) return; this.stopped = true; this.stopLocal(); this.stopPeer(); }

  private assertRunning() { if (this.stopped) throw new Error("Sharing adapter is closed"); }
  private collectionIds(record: SharedRecord<T>): string[] {
    if (this.options.collectionIds) return this.options.collectionIds(record);
    const data = record.data as Record<string, unknown> | null;
    if (!data || typeof data !== "object") return [];
    const value = data.collectionIds ?? data.collectionId;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : typeof value === "string" ? [value] : [];
  }
  private matches(record: SharedRecord<T>, scope: ShareScope) {
    return scope.kind === "document" ? record.id === scope.id : this.collectionIds(record).includes(scope.id);
  }
  private project(record: SharedRecord<T>): SharedRecord<unknown> {
    return { id: record.id, updatedAt: record.updatedAt, data: this.options.project ? this.options.project(record) : safeValue(record.data) };
  }
  private makeChange(record: SharedRecord<T>, grantId: string, parents: string[]): ReplicatedChange<T> {
    const grant = this.grants.get(grantId);
    if (!grant || grant.revokedAt || !this.matches(record, grant.scope)) throw new Error("Record is outside the active grant");
    const change: ReplicatedChange = { protocol: "mhr-share", version: 1, appId: this.options.appId, grantId, changeId: randomId(), origin: this.options.deviceId,
      clock: ++this.clock, recordId: record.id, deleted: false, record: this.project(record) as SharedRecord<T>, parents };
    this.changes.set(change.changeId, change);
    this.winners.set(record.id, change.changeId);
    return change as ReplicatedChange<T>;
  }
  private async sendChanges(grant: SharingGrant, changes: ReplicatedChange<T>[]) {
    if (grant.revokedAt || changes.length === 0) return;
    await this.options.peer.send(grant.peerId, { type: "changes", grantId: grant.id, changes });
  }
  private async captureLocal(records: SharedRecord<T>[]) {
    if (this.stopped) return;
    for (const grant of this.grants.values()) if (!grant.revokedAt) {
      const changes: ReplicatedChange<T>[] = [];
      for (const record of records) if (this.matches(record, grant.scope)) {
        const winnerId = this.winners.get(record.id);
        const winner = winnerId ? this.changes.get(winnerId) : undefined;
        const parents = winner?.grantId === grant.id ? [winner.changeId] : [];
        changes.push(this.makeChange(record, grant.id, parents));
      }
      await this.sendChanges(grant, changes);
    }
  }
  private async receive(peerId: string, message: PeerMessage<unknown>) {
    if (this.stopped) return;
    if (message.type === "revoke") {
      const grant = this.grants.get(message.grantId);
      if (grant && grant.peerId === peerId) grant.revokedAt = new Date().toISOString();
      return;
    }
    const grant = this.grants.get(message.grantId);
    if (!grant || grant.revokedAt || grant.peerId !== peerId) return;
    if (message.type === "sync-request") { await this.reconnect(peerId); return; }
    this.applyingRemote = true;
    try {
      for (const incoming of message.changes) {
        if (incoming.protocol !== "mhr-share" || incoming.version !== 1 || incoming.appId !== this.options.appId || incoming.grantId !== grant.id || !incoming.changeId || this.changes.has(incoming.changeId)) continue;
        if (incoming.deleted || !incoming.record || incoming.record.id !== incoming.recordId || !this.matches(incoming.record as SharedRecord<T>, grant.scope)) continue;
        this.clock = Math.max(this.clock, incoming.clock) + 1;
        const winnerId = this.winners.get(incoming.recordId);
        const prior = winnerId ? this.changes.get(winnerId) : undefined;
        this.changes.set(incoming.changeId, incoming as ReplicatedChange<T>);
        if (prior && !incoming.parents.includes(prior.changeId) && !prior.parents.includes(incoming.changeId)) {
          const candidates = this.conflicts.get(incoming.recordId) ?? [];
          if (!candidates.some(c => c.changeId === prior.changeId)) candidates.push(prior as ReplicatedChange<T>);
          candidates.push(incoming as ReplicatedChange<T>);
          this.conflicts.set(incoming.recordId, candidates);
        }
        if (!prior || compareChange(incoming, prior) > 0) {
          this.winners.set(incoming.recordId, incoming.changeId);
          await this.options.local.upsert(incoming.recordId, incoming.record.data as T);
        }
      }
    } finally { this.applyingRemote = false; }
  }
}
