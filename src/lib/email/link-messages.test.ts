import { LINK_MAX_AGE_S } from "@/lib/team/link-timing";
import { buildLinkEmail, escapeHtml, FALLBACK_INVITER, IGNORE_LINE, JOIN_IGNORE_LINE, JOIN_SIGN_IN_LINE, LINK_LIFETIME_LINE, SELF_RESET_IGNORE_LINE, SELF_RESET_LIFETIME_LINE } from "./link-messages";

const LINK = "https://tms.example/auth/callback?token_hash=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&type=invite";

describe("buildLinkEmail", () => {
  it("invite: subject, the action, the link, its lifetime and the ignore line", () => {
    const m = buildLinkEmail({ kind: "invite", inviterName: "Ann Admin", roomName: "Demo Freight", link: LINK });
    expect(m.subject).toBe("Ann Admin invited you to join Demo Freight on TMS");
    expect(m.text).toContain("Ann Admin invited you to join Demo Freight on TMS.");
    expect(m.text).toContain(`Set your password: ${LINK}`);
    expect(m.text).toContain(LINK_LIFETIME_LINE);
    expect(m.text).toContain(IGNORE_LINE);
    expect(m.html).toContain(">Set your password</a>");
    expect(m.html).toContain(`href="${LINK.replace(/&/g, "&amp;")}"`);
    expect(m.html).toContain(IGNORE_LINE);
  });

  it("the lifetime comes from the link rules", () => {
    expect(LINK_LIFETIME_LINE).toBe(`This link works once and expires in ${LINK_MAX_AGE_S / 86400} days.`);
    expect(LINK_LIFETIME_LINE).toContain("7 days");
  });

  it("reset: same shape, a new password", () => {
    const m = buildLinkEmail({ kind: "reset", inviterName: "Ann Admin", roomName: "Demo Freight", link: LINK });
    expect(m.subject).toBe("Ann Admin reset your access to Demo Freight on TMS");
    expect(m.text).toContain(`Set a new password: ${LINK}`);
    expect(m.html).toContain(">Set a new password</a>");
    expect(m.text).toContain(LINK_LIFETIME_LINE);
    expect(m.text).toContain(IGNORE_LINE);
  });

  it("self_reset: the person asked; the same button, the real 1-hour lifetime, nobody named", () => {
    const m = buildLinkEmail({ kind: "self_reset", link: LINK });
    expect(m.subject).toBe("Set a new password for TMS");
    expect(m.text.split("\n")[0]).toBe("You asked to set a new password for TMS.");
    expect(m.text).toContain(`Set a new password: ${LINK}`);
    expect(m.html).toContain(">Set a new password</a>");
    expect(SELF_RESET_LIFETIME_LINE).toBe("This link works once and expires in 1 hour.");
    expect(m.text).toContain(SELF_RESET_LIFETIME_LINE);
    expect(m.text).not.toContain(LINK_LIFETIME_LINE);
    expect(m.text).toContain(SELF_RESET_IGNORE_LINE);
    expect(m.html).toContain(SELF_RESET_LIFETIME_LINE);
    expect(m.text).not.toContain(FALLBACK_INVITER);
  });

  it("escapes every interpolated value in the HTML", () => {
    const m = buildLinkEmail({ kind: "invite", inviterName: `<script>alert("x")</script>`, roomName: `Tom & Jerry's <b>Haul</b>`, link: LINK });
    expect(m.html).not.toContain("<script>");
    expect(m.html).not.toContain("<b>Haul</b>");
    expect(m.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(m.html).toContain("Tom &amp; Jerry&#39;s &lt;b&gt;Haul&lt;/b&gt;");
    // The plain text part is not HTML: it keeps the names as they are.
    expect(m.text).toContain(`Tom & Jerry's <b>Haul</b>`);
  });

  it("a link that tries to break out of the attribute stays inside it", () => {
    const m = buildLinkEmail({ kind: "invite", inviterName: "Ann", roomName: "Demo", link: `https://x.test/"><img src=x>` });
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain("&quot;&gt;&lt;img src=x&gt;");
  });

  it("one-line subject; a blank inviter name falls back", () => {
    const m = buildLinkEmail({ kind: "invite", inviterName: "  ", roomName: "Demo\r\nBcc: x@y.z", link: LINK });
    expect(m.subject).toBe(`${FALLBACK_INVITER} invited you to join Demo Bcc: x@y.z on TMS`);
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it("plain: no images, no external assets, no tracking, no exclamation marks", () => {
    for (const input of [
      { kind: "invite", inviterName: "Ann", roomName: "Demo", link: LINK },
      { kind: "reset", inviterName: "Ann", roomName: "Demo", link: LINK },
      { kind: "self_reset", link: LINK },
    ] as const) {
      const m = buildLinkEmail(input);
      expect(m.html).not.toMatch(/<img|<script|<link|<style|url\(|src=/i);
      // The only addresses in the message are the link itself.
      const hrefs = [...m.html.matchAll(/https?:\/\/[^\s"<]+/g)].map((x) => x[0]);
      expect(new Set(hrefs)).toEqual(new Set([LINK.replace(/&/g, "&amp;")]));
      expect(`${m.subject} ${m.text}`).not.toContain("!");
    }
  });
});

describe("escapeHtml", () => {
  it("escapes the five characters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});

describe("buildLinkEmail: a room invitation of an existing account (migration 0026)", () => {
  it("names the room first and the inviter only after 'Invited by'; sign in to accept; nothing changes; the invite lifetime", () => {
    const m = buildLinkEmail({ kind: "join", inviterName: "Ann Admin", roomName: "North Freight", link: LINK });
    expect(m.subject).toBe("You were invited to join North Freight on TMS");
    expect(m.text.split("\n")[0]).toBe("You were invited to join North Freight on TMS.");
    expect(m.text.split("\n")[1]).toBe("Invited by Ann Admin.");
    expect(m.text).toContain(JOIN_SIGN_IN_LINE);
    expect(JOIN_SIGN_IN_LINE).toMatch(/password and your other companies stay as they are/);
    expect(m.text).toContain(`Review the invitation: ${LINK}`);
    expect(m.text).toContain(LINK_LIFETIME_LINE);
    expect(m.text).toContain(JOIN_IGNORE_LINE);
    expect(m.text).not.toMatch(/set (a new|your) password/i);
    expect(m.html).toContain(">Review the invitation</a>");
    expect(m.html).toContain(escapeHtml(JOIN_SIGN_IN_LINE));
  });

  it("escapes and flattens the names, falls back when they are empty, and never says more than the link", () => {
    const m = buildLinkEmail({ kind: "join", inviterName: "<b>Eve</b>\r\nBcc: x", roomName: "", link: LINK });
    expect(m.subject).toBe("You were invited to join a company on TMS");
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).not.toContain("<b>Eve</b>");
    const n = buildLinkEmail({ kind: "join", inviterName: "", roomName: "North Freight", link: LINK });
    expect(n.text.split("\n")[1]).toBe(`Invited by ${FALLBACK_INVITER}.`);
    // A name that poses as the sender still reads as the inviter's, after "Invited by".
    const pose = buildLinkEmail({ kind: "join", inviterName: "North Freight security team", roomName: "North Freight", link: LINK });
    expect(pose.text.split("\n")[0]).toBe("You were invited to join North Freight on TMS.");
    expect(pose.text.split("\n")[1]).toBe("Invited by North Freight security team.");
  });

  it("a room named like the product is not repeated: no \"TMS on TMS\"", () => {
    for (const roomName of ["TMS", "tms", " T.M.S. "]) {
      expect(buildLinkEmail({ kind: "invite", inviterName: "Ann Admin", roomName, link: LINK }).subject).toBe("Ann Admin invited you to join TMS");
      expect(buildLinkEmail({ kind: "reset", inviterName: "Ann Admin", roomName, link: LINK }).subject).toBe("Ann Admin reset your access to TMS");
      const join = buildLinkEmail({ kind: "join", inviterName: "Ann Admin", roomName, link: LINK });
      expect(join.subject).toBe("You were invited to join TMS");
      expect(join.text.split("\n")[0]).toBe("You were invited to join TMS.");
    }
    // A name that only contains the product's name keeps both.
    expect(buildLinkEmail({ kind: "invite", inviterName: "Ann Admin", roomName: "TMS Freight", link: LINK }).subject).toBe("Ann Admin invited you to join TMS Freight on TMS");
  });
});
