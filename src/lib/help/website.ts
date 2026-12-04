import type { HelpTopic } from "./types";

/** Help for managing the website from chat and its photos (docs/designs/sites/mcp-site-editing.md). */
export const WEBSITE_TOPICS: HelpTopic[] = [
  {
    id: "website",
    title: "Changing your website",
    text: [
      "Your website has a draft, a staging copy for checking, and the live site the public sees. Changing the draft never touches the other two.",
      "Ask for changes in plain words, here with Roadie or in Claude: new pages, new wording, a new look. Then \"publish to staging\", check the link, and \"publish it live\". Only band admins can publish. Roadie asks you to tap Yes before anything goes live or is rolled back. The Website page has the same buttons, a preview and the History of every version.",
      "Photos: on the Website page, drag them onto Photos or pick them. In Roadie, drag one into the chat on a computer, or tap the photo button on a phone, then say where it goes. In Claude, ask for the photo box and drag or pick photos there; if no box appears, use the link it gives to the Website page. A photo attached to a message in Claude can't be put on the site. Photos in the band's Socials folder in Drive work too, including iPhone HEIC ones. Uploads must be JPEG, PNG or WebP.",
      "A photo is in the draft until a page uses it and you publish. Publishing removes where it was taken and other hidden details.",
      "Undo: \"roll back the live site\" shows an earlier version again. \"Put the draft back to version 4\" restores the draft too, otherwise the next publish brings the changes back.",
      "Chat can also change the site's title, description, fonts, share picture, signup button words and redirects within the site, and the band's links (Spotify, Instagram and so on). It can't change the domain, the signup form, Kit, the contact-form email address, automatic show updates, or redirects to other websites.",
    ].join("\n\n"),
    related: ["websiteForms"],
  },
];
