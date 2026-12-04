import type { HelpTopic } from "./types";

/** Help text for the fan email list. Page-specific wording is added with the pages; this is what the list and the commands do. */
export const FAN_TOPICS: HelpTopic[] = [
  {
    id: "fans",
    title: "Fans and the email list",
    text: [
      "Fans are the people who signed up for the band's email list. They sign up on the band's public list page (no login, no app), where they give an email, optionally a first name, and the show they're at or a city. The page picks the show on its own while it's on, and the morning after; they can change it.",
      "Only confirmed and played shows count, never holds, canceled or dropped ones. Each show is read in its venue's time zone (the band's own when the venue has none). A fan who signs up again is merged into the same record, with the new city and show added.",
      "Admins can see the fans, add one from a paper sheet, correct one, or delete one for good. Everyone else in the band sees counts only (how many in total, by city, by show, near a place), never an address.",
      "\"Export new fans\" gives the fans not yet sent to the band's email provider as a CSV with email_address and first_name columns, which Kit and other providers import. Copy or download it, import it there, then mark those fans as sent. A fan marked as sent is never offered again.",
      "With Kit connected (Website, Forms), a website signup goes into Kit right away and is already marked as sent. The list shows what Kit says: not confirmed yet, unsubscribed, bounced or marked as spam. If Kit didn't take a signup, the fan is still saved and \"Send to Kit again\" retries it; it's in the export too. Signups from the list page and paper sheets are not sent on their own: use the export.",
      "\"Fans near\" a place counts fans who signed up from a city within 60 miles by default, in a straight line. Cities are placed on the map when the fan signs up.",
    ].join("\n\n"),
    related: ["showPage", "websiteForms"],
  },
  {
    id: "websiteForms",
    title: "Your website's contact form and mailing-list signup",
    text: [
      "A page of your website can hold a contact form (name, email, message) and a mailing-list signup. Ask Roadie to add one; it goes live when you publish.",
      "Contact messages are emailed from the band's booking Gmail (or an admin's), to the address in Website, Forms. Reply answers the visitor. Every message is also listed there, with whether it was emailed.",
      "Until you connect an email provider, signups go to your fan list in Roadie.",
      "Kit: copy a v4 API key from Kit (Settings, Developer), paste it into Website, Forms, and press Connect Kit. A signup on your website is then saved to Fans and added to Kit at once; Kit emails the confirmation link from the Kit form you pick, and sends your newsletters. Unsubscribes, bounces and complaints in Kit show on Fans. Turn the fan list on first.",
      "Another provider: paste its form's HTML embed code into Website, Forms, and publish. Signups then go straight to the provider and don't show in Roadie.",
    ].join("\n\n"),
    related: ["fans"],
  },
];
