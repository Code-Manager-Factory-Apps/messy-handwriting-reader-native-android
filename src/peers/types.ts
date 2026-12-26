export type ShareScope = "transcripts" | "collections";

export interface DeviceIdentity {
  id: string;
  label: string;
  /** Public key fingerprint, never a private key or secret. */
  fingerprint: string;
}

export interface PeerDevice extends DeviceIdentity {
  pairedAt: number;
  scopes: ShareScope[];
  lastSeenAt?: number;
}

export interface Invitation {
  version: 1;
  id: string;
  issuedAt: number;
  expiresAt: number;
  inviter: DeviceIdentity;
  scopes: ShareScope[];
  /** Complete browser WebRTC offer or answer; native invitations use a room code. */
  signal?: string;
  proof: string;
}

export interface LocalKeyVault {
  /** Platform implementation stores secret material in Keychain/Keystore/DPAPI. */
  getOrCreateIdentity(): Promise<DeviceIdentity>;
  sign(data: string): Promise<string>;
  verify(identity: DeviceIdentity, data: string, proof: string): Promise<boolean>;
}

export interface DirectPeerChannel {
  readonly encrypted: true;
  readonly peer: DeviceIdentity;
  send(payload: Uint8Array): Promise<void>;
  close(): void;
}

export interface DirectPeerTransport {
  /** Must connect only to a directly reachable peer; no signaling, STUN or relay. */
  connect(invitation: Invitation, localScopes: ShareScope[]): Promise<DirectPeerChannel>;
  /** Create a fully gathered WebRTC offer for QR exchange, with no ICE servers. */
  createBrowserOffer(scopes: ShareScope[]): Promise<string>;
  /** Answer a QR offer and return complete gathered answer text for the second QR. */
  answerBrowserOffer(offer: string, scopes: ShareScope[]): Promise<string>;
  /** Apply the scanned answer to the retained offerer session. */
  completeBrowserOffer?(offer: string, answer: string): Promise<DirectPeerChannel>;
}

export interface PeerStore {
  list(): Promise<PeerDevice[]>;
  save(peer: PeerDevice): Promise<void>;
  remove(id: string): Promise<void>;
  wasInvitationUsed(id: string): Promise<boolean>;
  markInvitationUsed(id: string, expiresAt: number): Promise<void>;
}

export interface PeerControllerOptions {
  vault: LocalKeyVault;
  transport: DirectPeerTransport;
  store: PeerStore;
  now?: () => number;
  invitationLifetimeMs?: number;
}

export class PeerError extends Error {
  constructor(message: string, readonly code: "invalid-invite" | "expired" | "replayed" | "mismatched-peer" | "scope-denied" | "unpaired" | "transport") {
    super(message);
    this.name = "PeerError";
  }
}
