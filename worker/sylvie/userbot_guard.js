// Cycle 129: loop guard for the userbot surface.
//
// In groups, the bot account's replies (sent through the Bot API) and the
// userbot account's own messages reach the userbot event stream as NON-outgoing
// events. The outgoing-only checks let them through, so Sylvie answered her own
// answers. This pure predicate decides whether an event's sender is one of
// Sylvie's own identities. The caller decides which chat types it applies to.

// True when the event's sender id equals one of the given own identities.
// selfIds may contain empty, non-numeric or undefined entries; they never match.
export function isUserbotSelfSpeech(ev, selfIds) {
  const fromId = String(ev?.fromId ?? "");
  if (!/^\d{1,20}$/.test(fromId)) return false;
  return (Array.isArray(selfIds) ? selfIds : []).some((id) => {
    const v = String(id ?? "").trim();
    return /^\d{1,20}$/.test(v) && v === fromId;
  });
}
