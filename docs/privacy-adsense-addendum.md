# Privacy policy addendum for Google AdSense (DRAFT, not published)

**Status:** draft only. This text is **not** on the live site and must not be added to `/privacy/`
until the Phase 3 AdSense gate is approved (TOOLS_ROADMAP.md §1 rule 14, §15.1) and the ad code is
actually about to ship. Publishing it earlier would make the privacy policy untrue: today the site
serves no ads and sets no advertising cookies.

<!--
Source of the required wording: Google AdSense Help, "Privacy and cookie policy requirements"
https://support.google.com/adsense/answer/1348695
Google asks publishers to disclose that third-party vendors, including Google, use cookies to serve
ads based on a user's prior visits, how Google's advertising cookies work, and how users can opt out.
The older "DoubleClick DART cookie" paragraph is legacy wording; the clauses below use the current
text. EEA/UK/Swiss consent requirement: https://support.google.com/adsense/answer/13554116 and
https://www.google.com/about/company/user-consent-policy/
-->

## Where it goes

Insert as a new `## Advertising` section on `/privacy/` directly after "Cookies and local storage",
and rewrite that section's first sentence (which currently says the site sets no cookies) in the same
commit. Bump `LAST_UPDATED` and add a "Changes" entry: "Added advertising on utility tool pages".

## Draft section text

### Advertising

Some pages on this site show advertisements served by Google AdSense. Ads appear only inside the
written guide below a utility tool, never inside a tool itself, and never on articles, the homepage,
the topic hubs, or the services, about, contact, privacy and terms pages.

Third-party vendors, including Google, use cookies to serve ads based on your prior visits to this
website or to other websites. Google's use of advertising cookies enables it and its partners to serve
ads to you based on your visit to this site and/or other sites on the Internet.

You may opt out of personalized advertising by visiting
[Google Ads Settings](https://www.google.com/settings/ads). You can also opt out of some third-party
vendors' use of cookies for personalized advertising at [www.aboutads.info](https://www.aboutads.info).
Ads you see after opting out are still shown, but are not based on your interests.

The advertising vendors that may set cookies on these pages are listed on Google's page of
[certified ad technology providers](https://support.google.com/admanager/answer/9012903). Each is
responsible for its own privacy practices.

### Consent (EEA, UK and Switzerland)

If you visit from the European Economic Area, the United Kingdom or Switzerland, no advertising
cookie is set until you choose in the consent dialog shown on your first visit. The dialog is a
Google-certified consent management platform that follows the IAB Transparency and Consent Framework.
You can change or withdraw your choice at any time from the "Privacy settings" link in the footer.
Your choice is recorded as required by Google's EU User Consent Policy.

### US state privacy

If you visit from a US state with a consumer privacy law, you can limit the use of your data for
personalized advertising from the same "Privacy settings" link; Google then processes the ad request
in restricted data processing mode.

## Cookies section rewrite (replaces the current first sentence)

> The site itself sets no cookies. On the utility tool pages that carry advertising, Google and its
> certified partners may set advertising cookies as described under "Advertising", subject to your
> consent where the law requires it. The site also uses the browser's own storage for three settings
> that never leave your device: ...

## Checklist before publishing (TOOLS_ROADMAP.md §15.4)

- [ ] Owner approval of the Phase 3 gate recorded in §17.
- [ ] `public/ads.txt` with the publisher ID.
- [ ] Certified CMP configured (AdSense "Privacy & messaging" qualifies) and a footer "Privacy settings" link that reopens it.
- [ ] US state regulations message configured; restricted data processing reviewed.
- [ ] CSP (`public/_headers`) extended with Google's ad domains on eligible pages only.
- [ ] `/terms/` already exists (this branch).
- [ ] Re-run `npm run seo:check` and `npm run security:check`; refresh the baseline for the approved privacy change.
