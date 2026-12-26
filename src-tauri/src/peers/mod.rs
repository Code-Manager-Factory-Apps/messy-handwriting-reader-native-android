//! Pairing policy helpers for native LAN adapters.
//!
//! The platform adapter must bind the returned fingerprint to a local
//! Keychain/Keystore/DPAPI protected identity and run the room code through a
//! PAKE before opening the direct encrypted transport. This module deliberately
//! contains no signaling or relay client.

use std::collections::HashSet;

pub const INVITATION_TTL_SECONDS: u64 = 300;
pub const ROOM_CODE_LENGTH: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InviteError {
    Malformed,
    Expired,
    TooLong,
    Replayed,
    MismatchedPeer,
    ScopeDenied,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InviteClaims<'a> {
    pub id: &'a str,
    pub issued_at: u64,
    pub expires_at: u64,
    pub inviter_id: &'a str,
    pub fingerprint: &'a str,
    pub scopes: &'a [String],
}

/// Validate invitation timing and atomically consume its nonce before transport.
pub fn consume_invitation(
    invite: &InviteClaims<'_>,
    now: u64,
    used_ids: &mut HashSet<String>,
) -> Result<(), InviteError> {
    if invite.id.is_empty() || invite.inviter_id.is_empty() || invite.fingerprint.is_empty() || invite.scopes.is_empty() {
        return Err(InviteError::Malformed);
    }
    if invite.expires_at <= now || invite.issued_at > now.saturating_add(30) {
        return Err(InviteError::Expired);
    }
    if invite.expires_at <= invite.issued_at || invite.expires_at - invite.issued_at > INVITATION_TTL_SECONDS {
        return Err(InviteError::TooLong);
    }
    if !used_ids.insert(invite.id.to_owned()) {
        return Err(InviteError::Replayed);
    }
    Ok(())
}

/// Compare both stable device ID and key fingerprint after PAKE/transport setup.
pub fn verify_connected_peer(claims: &InviteClaims<'_>, peer_id: &str, fingerprint: &str) -> Result<(), InviteError> {
    if claims.inviter_id != peer_id || claims.fingerprint != fingerprint {
        return Err(InviteError::MismatchedPeer);
    }
    Ok(())
}

/// Grant only scopes both offered by the inviter and explicitly approved locally.
pub fn consented_scopes<'a>(offered: &'a [String], approved: &'a [String]) -> Result<Vec<&'a str>, InviteError> {
    let granted: Vec<&str> = approved.iter().filter(|scope| offered.contains(scope)).map(String::as_str).collect();
    if granted.is_empty() { return Err(InviteError::ScopeDenied); }
    Ok(granted)
}

/// Parse user-entered room codes without accepting ambiguous or malformed input.
pub fn normalize_room_code(input: &str) -> Result<String, InviteError> {
    let normalized: String = input.trim().to_ascii_uppercase().chars().filter(|c| *c != '-' && *c != ' ').collect();
    if normalized.len() != ROOM_CODE_LENGTH || !normalized.bytes().all(|c| b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ".contains(&c)) {
        return Err(InviteError::Malformed);
    }
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_expired_and_replayed_invites() {
        let mut used = HashSet::new();
        let scopes = vec![String::from("transcripts")];
        let expired = InviteClaims { id: "one", issued_at: 1, expires_at: 10, inviter_id: "device-a", fingerprint: "sha256:abc", scopes: &scopes };
        let valid = InviteClaims { expires_at: 20, ..expired.clone() };
        assert_eq!(consume_invitation(&expired, 10, &mut used), Err(InviteError::Expired));
        assert_eq!(consume_invitation(&valid, 10, &mut used), Ok(()));
        assert_eq!(consume_invitation(&valid, 10, &mut used), Err(InviteError::Replayed));
    }

    #[test]
    fn rejects_mismatched_fingerprint_and_limits_scope() {
        let scopes = vec![String::from("transcripts")];
        let invite = InviteClaims { id: "one", issued_at: 1, expires_at: 20, inviter_id: "device-a", fingerprint: "sha256:abc", scopes: &scopes };
        assert_eq!(verify_connected_peer(&invite, "device-a", "sha256:wrong"), Err(InviteError::MismatchedPeer));
        assert_eq!(consented_scopes(&[String::from("transcripts")], &[String::from("collections")]), Err(InviteError::ScopeDenied));
    }

    #[test]
    fn room_codes_ignore_display_separators() {
        assert_eq!(normalize_room_code("ABCD-2345"), Ok(String::from("ABCD2345")));
        assert_eq!(normalize_room_code("OBCD2345"), Err(InviteError::Malformed));
    }
}
