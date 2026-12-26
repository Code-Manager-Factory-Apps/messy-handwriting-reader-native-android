import { describe, expect, it } from "vitest";
import { ScopedTier2Adapter, type PeerMessage, type PeerPort, type PortableBundle, type SharedRecord, type StorageAdapter } from "../../src/sharing/tier2";

type Data = Record<string, unknown>;
class MemoryStorage implements StorageAdapter<Data> {
  readonly tier = 1; private rows = new Map<string, SharedRecord<Data>>(); private listeners = new Set<(rows: SharedRecord<Data>[]) => void>();
  async list() { return [...this.rows.values()]; } async get(id: string) { return this.rows.get(id) ?? null; }
  async upsert(id: string, data: Data) { const row = { id, updatedAt: new Date().toISOString(), data }; this.rows.set(id, row); this.emit(); return row; }
  async remove(id: string) { const removed = this.rows.delete(id); if (removed) this.emit(); return removed; }
  subscribe(fn: (rows: SharedRecord<Data>[]) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  async exportBundle(): Promise<PortableBundle<Data>> { return { schemaVersion: 1, appId: "test", exportedAt: "", records: await this.list() }; }
  async importBundle(bundle: PortableBundle<Data>) { for (const row of bundle.records) this.rows.set(row.id, row); this.emit(); return bundle.records.length; }
  private emit() { for (const fn of this.listeners) fn([...this.rows.values()]); }
}
class Link<T> {
  queue: Array<{ from: string; to: string; message: PeerMessage<T> }> = [];
  listeners = new Map<string, Set<(peerId: string, message: PeerMessage<T>) => void>>();
  port(id: string): PeerPort<T> {
    let listeners = this.listeners.get(id); if (!listeners) { listeners = new Set(); this.listeners.set(id, listeners); }
    return { send: async (to, message) => { this.queue.push({ from: id, to, message }); }, subscribe: fn => { listeners!.add(fn); return () => listeners!.delete(fn); } };
  }
  flush() { while (this.queue.length) { const packet = this.queue.shift()!; for (const fn of this.listeners.get(packet.to) ?? []) fn(packet.from, packet.message); } }
}

describe("scoped Tier 2 sharing", () => {
  it("replicates only granted transcript data, syncs corrections and stops on unpair", async () => {
    const link = new Link<unknown>(), source = new MemoryStorage(), target = new MemoryStorage();
    await source.upsert("doc-1", { title: "Recipe", collectionId: "recipes", text: "first", photo: "private-bytes", pages: [{ text: "hello", image: new Blob(["secret"]) }] });
    await source.upsert("doc-2", { collectionId: "letters", text: "private" });
    const a = new ScopedTier2Adapter({ appId: "mhr", deviceId: "a", local: source, peer: link.port("a") });
    const b = new ScopedTier2Adapter({ appId: "mhr", deviceId: "b", local: target, peer: link.port("b") });
    const grant = await a.grant("b", { kind: "document", id: "doc-1" }); b.acceptGrant(grant, "a"); link.flush();
    expect((await target.get("doc-1"))?.data.text).toBe("first"); expect(await target.get("doc-2")).toBeNull();
    expect(JSON.stringify(await target.get("doc-1"))).not.toMatch(/photo|image|secret/);
    await source.upsert("doc-1", { collectionId: "recipes", text: "corrected" });
    await a.reconnect("b"); link.flush();
    expect((await target.get("doc-1"))?.data.text).toBe("corrected");
    expect(await a.unpair("b")).toBe(1); await source.upsert("doc-1", { text: "after unpair" }); link.flush();
    expect((await target.get("doc-1"))?.data.text).toBe("corrected"); a.destroy(); b.destroy();
  });

  it("deduplicates replay and keeps concurrent versions recoverable", async () => {
    const link = new Link<unknown>(), source = new MemoryStorage(), target = new MemoryStorage();
    await source.upsert("d", { collectionId: "c", text: "base" });
    const a = new ScopedTier2Adapter({ appId: "mhr", deviceId: "a", local: source, peer: link.port("a") });
    const b = new ScopedTier2Adapter({ appId: "mhr", deviceId: "b", local: target, peer: link.port("b") });
    const grant = await a.grant("b", { kind: "collection", id: "c" }); b.acceptGrant(grant, "a"); link.flush();
    const original = a.getChanges().filter(c => c.grantId === grant.id);
    const replay: PeerMessage<unknown> = { type: "changes", grantId: grant.id, changes: original };
    link.queue.push({ from: "a", to: "b", message: replay }); link.flush(); const count = b.getChanges().length;
    link.queue.push({ from: "a", to: "b", message: replay }); link.flush(); expect(b.getChanges().length).toBe(count);
    const branch = { ...original[0], changeId: "branch", origin: "b", parents: [] as string[], record: { id: "d", updatedAt: "later", data: { collectionId: "c", text: "branch" } } };
    link.queue.push({ from: "a", to: "b", message: { type: "changes", grantId: grant.id, changes: [branch] } }); link.flush();
    expect(b.getConflicts("d").length).toBeGreaterThanOrEqual(1); a.destroy(); b.destroy();
  });

  it("exercises a 30 participant group and rejects participant 31", async () => {
    const link = new Link<unknown>(), ownerStore = new MemoryStorage();
    const owner = new ScopedTier2Adapter({ appId: "mhr", deviceId: "owner", local: ownerStore, peer: link.port("owner"), maxParticipants: 30 });
    const peers = Array.from({ length: 29 }, (_, i) => new ScopedTier2Adapter({ appId: "mhr", deviceId: `peer-${i}`, local: new MemoryStorage(), peer: link.port(`peer-${i}`) }));
    for (let i = 0; i < peers.length; i++) {
      await ownerStore.upsert(`doc-${i}`, { text: `transcript ${i}` });
      const grant = await owner.grant(`peer-${i}`, { kind: "document", id: `doc-${i}` }); peers[i].acceptGrant(grant, "owner");
    }
    link.flush();
    expect(owner.getGrants()).toHaveLength(30);
    for (let i = 0; i < peers.length; i++) expect((await peers[i].get(`doc-${i}`))?.data.text).toBe(`transcript ${i}`);
    await expect(owner.grant("peer-29", { kind: "document", id: "doc-29" })).rejects.toThrow("30 participants");
    for (const peer of peers) peer.destroy(); owner.destroy();
  });
});
