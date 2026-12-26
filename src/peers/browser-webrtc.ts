import type { DirectPeerChannel, DirectPeerTransport, DeviceIdentity, Invitation, ShareScope } from "./types";
import { PeerError } from "./types";

/** WebRTC transport that accepts only direct, DTLS protected data channels. */
export class BrowserWebRtcTransport implements DirectPeerTransport {
  private readonly offers = new Map<string, RTCPeerConnection>();
  private readonly answers = new Map<string, RTCPeerConnection>();

  constructor(private readonly identity: () => Promise<DeviceIdentity>) {}

  async createBrowserOffer(_scopes: ShareScope[]): Promise<string> {
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.createDataChannel("messy-reader", { ordered: true });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIce(pc);
    const signal = JSON.stringify(pc.localDescription);
    this.offers.set(signal, pc);
    return signal;
  }

  async answerBrowserOffer(offer: string, _scopes: ShareScope[]): Promise<string> {
    const parsed = parseDescription(offer, "offer");
    const pc = new RTCPeerConnection({ iceServers: [] });
    await pc.setRemoteDescription(parsed);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIce(pc);
    const signal = JSON.stringify(pc.localDescription);
    this.answers.set(signal, pc);
    return signal;
  }

  /** QR exchange needs the remote answer applied by the offer creator before use. */
  async connect(invitation: Invitation, _localScopes: ShareScope[]): Promise<DirectPeerChannel> {
    void invitation;
    throw new PeerError("Browser pairing requires exchanging both QR codes. Apply the scanned answer with completeBrowserOffer().", "transport");
  }

  async completeBrowserOffer(offerSignal: string, answerSignal: string): Promise<DirectPeerChannel> {
    const pc = this.offers.get(offerSignal);
    if (!pc) throw new PeerError("The offer session expired. Create a fresh QR invitation.", "expired");
    await pc.setRemoteDescription(parseDescription(answerSignal, "answer"));
    const channel = await new Promise<RTCDataChannel>((resolve, reject) => {
      const timer = setTimeout(() => reject(new PeerError("The direct peer connection timed out.", "transport")), 30_000);
      const data = (event: RTCDataChannelEvent) => { clearTimeout(timer); resolve(event.channel); };
      pc.ondatachannel = data;
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") { clearTimeout(timer); reject(new PeerError("A direct connection could not be established on this network.", "transport")); }
      };
    });
    this.offers.delete(offerSignal);
    const identity = await this.identity();
    return {
      encrypted: true,
      peer: identity,
      send: async payload => {
        if (channel.readyState !== "open") throw new PeerError("The peer connection is not open.", "transport");
        channel.send(payload);
      },
      close: () => { channel.close(); pc.close(); },
    };
  }
}

function parseDescription(text: string, type: "offer" | "answer"): RTCSessionDescriptionInit {
  try {
    const value = JSON.parse(text) as RTCSessionDescriptionInit;
    if (value.type !== type || typeof value.sdp !== "string" || !value.sdp.includes("a=fingerprint:")) throw new Error("bad description");
    return value;
  } catch { throw new PeerError("The browser QR data is not a valid complete offer or answer.", "invalid-invite"); }
}

function waitForIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new PeerError("Local network details could not be gathered.", "transport")), 15_000);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") { clearTimeout(timeout); resolve(); }
    };
  });
}
