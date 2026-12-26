import { describe, expect, it } from "vitest";
import { PeerController } from "../../src/peers/peer-controller";
import { PeerError, type DeviceIdentity, type Invitation, type PeerDevice, type ShareScope } from "../../src/peers/types";

const alice: DeviceIdentity = { id: "alice", label: "Alice phone", fingerprint: "sha256:a" };
const bob: DeviceIdentity = { id: "bob", label: "Bob laptop", fingerprint: "sha256:b" };

function fixture(peer: DeviceIdentity = alice) {
  let now = 1_000;
  const used = new Set<string>();
  const peers = new Map<string, PeerDevice>();
  let connectedPeer = peer;
  let closed = false;
  const controller = new PeerController({
    now: () => now,
    vault: {
      getOrCreateIdentity: async () => bob,
      sign: async data => `signed:${data}`,
      verify: async (identity, data, proof) => proof === `signed:${data}` && identity.id === alice.id,
    },
    store: {
      list: async () => [...peers.values()], save: async item => { peers.set(item.id, item); }, remove: async id => { peers.delete(id); },
      wasInvitationUsed: async id => used.has(id), markInvitationUsed: async id => { used.add(id); },
    },
    transport: {
      connect: async () => ({ encrypted: true, peer: connectedPeer, send: async () => {}, close: () => { closed = true; } }),
      createBrowserOffer: async () => "offer-sdp",
      answerBrowserOffer: async () => "answer-sdp",
    },
  });
  return { controller, peers, used, setNow: (value: number) => { now = value; }, setPeer: (value: DeviceIdentity) => { connectedPeer = value; }, isClosed: () => closed };
}

async function invite(): Promise<Invitation> {
  const inviter = alice;
  const unsigned = { version: 1 as const, id: "invite-1", issuedAt: 1_000, expiresAt: 301_000, inviter, scopes: ["transcripts"] as ShareScope[] };
  return { ...unsigned, proof: `signed:${JSON.stringify(unsigned)}` };
}

describe("peer pairing policy", () => {
  it("pairs with explicit scope consent and rejects replay", async () => {
    const f = fixture();
    const invitation = await invite();
    const paired = await f.controller.acceptInvitation(invitation, ["transcripts"]);
    expect(paired.scopes).toEqual(["transcripts"]);
    await expect(f.controller.acceptInvitation(invitation, ["transcripts"])).rejects.toMatchObject<Partial<PeerError>>({ code: "replayed" });
  });

  it("rejects expired and mismatched invitations", async () => {
    const expired = fixture();
    expired.setNow(301_000);
    await expect(expired.controller.acceptInvitation(await invite(), ["transcripts"])).rejects.toMatchObject({ code: "expired" });
    const mismatch = fixture();
    mismatch.setPeer(bob);
    await expect(mismatch.controller.acceptInvitation(await invite(), ["transcripts"])).rejects.toMatchObject({ code: "mismatched-peer" });
  });

  it("unpair closes the channel and blocks reconnection", async () => {
    const f = fixture();
    await f.controller.acceptInvitation(await invite(), ["transcripts"]);
    await f.controller.unpair(alice.id);
    expect(f.isClosed()).toBe(true);
    await expect(f.controller.send(alice.id, new Uint8Array([1]), "transcripts")).rejects.toMatchObject({ code: "unpaired" });
  });

  it("creates offer QR data and completes answer QR exchange without a service", async () => {
    const f = fixture();
    const offer = await f.controller.createBrowserQrOffer(["transcripts"]);
    expect(offer.signal).toBe("offer-sdp");
    await expect(f.controller.answerBrowserQrOffer(offer, ["transcripts"])).resolves.toBe("answer-sdp");
  });
});
