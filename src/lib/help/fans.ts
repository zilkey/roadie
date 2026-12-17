import type { HelpTopic } from "./types";

/** Help text for the fan email list. Page-specific wording is added with the pages; this is what the list and the commands do. */
export const FAN_TOPICS: HelpTopic[] = [
  {
    id: "fans",
    title: "Fans and the email list",
    text: [
      "Email list, in the main menu, is the band's whole list for admins. With Kit connected it is Kit's own list, live: everyone in Kit with every custom field, as a spreadsheet. The row of boxes at the top adds someone (only the email is needed; they're subscribed right away, with no confirmation email). The search box looks in every column. Click a cell and type to change an address, name or custom field; it saves to Kit by itself and Undo puts it back. Click a column's name to sort. Each row ends with Unsubscribe: it happens at once with an Undo, and nobody is deleted. Unsubscribed people stay on the list, marked with who unsubscribed them; the Unsubscribed filter shows them, and Resubscribe puts them back (Kit may email them a link to confirm). Someone who unsubscribed themselves is only sent a confirm email if you say so; bounced and marked-as-spam addresses can't be resubscribed. + New column adds a custom field; rename or delete one in Kit. Roadie can't change Kit's list from chat, except to add someone.",
      "Fans are the people who signed up for the band's email list. They sign up on the band's public list page (no login, no app), where they give an email, optionally a first name, and the show they're at or a city. The page picks the show on its own while it's on, and the morning after; they can change it.",
      "Only confirmed and played shows count, never holds, canceled or dropped ones. Each show is read in its venue's time zone (the band's own when the venue has none). A fan who signs up again is merged into the same record, with the new city and show added.",
      "Admins can see the fans, add one from a paper sheet, correct one, or unsubscribe one (nobody is ever deleted: they stay, marked unsubscribed, and can be resubscribed). A fan added this way goes on the Kit list too when Kit is connected. Everyone else in the band sees counts only (how many in total, by city, by show, near a place), never an address.",
      "\"Export new fans\" gives the fans not yet sent to the band's email provider as a CSV with email_address and first_name columns, which Kit and other providers import. Copy or download it, import it there, then mark those fans as sent. A fan marked as sent is never offered again.",
      "With Kit connected and a Kit form chosen (Website, Forms), a website or fan page signup goes into Kit right away and is already marked as sent. Kit emails them a link to confirm. The list shows what Kit says: not confirmed yet, unsubscribed, bounced or marked as spam. Someone who unsubscribed, bounced or complained before is not added again by signing up: the fan shows why. If Kit didn't take a signup, or no Kit form is chosen yet, the fan is still saved and \"Put them on the list\" on the Email list page retries it; it's in the export too. Signups from the list page and paper sheets are not sent on their own: use the export.",
      "Unsubscribing a fan also unsubscribes them in Kit when Kit is connected; undoing it puts them back in Kit, and Kit may email them a link to confirm. If Kit can't be reached, Roadie says Kit still has the address.",
      "\"Fans near\" a place counts fans who signed up from a city within 60 miles by default, in a straight line. Cities are placed on the map when the fan signs up.",
    ].join("\n\n"),
    related: ["showPage", "websiteForms"],
  },
  {
    id: "websiteForms",
    title: "Your website's contact form and mailing-list signup",
    text: [
      "A page of your website can hold a contact form (name, email, message) and a mailing-list signup. Ask Roadie to add one; it goes live when you publish.",
      "Every contact message is kept in Roadie, in Website, Forms, whatever happens to the email. It is emailed from the band's booking Gmail, or if that fails from an admin's, to the address in Website, Forms. Reply answers the visitor.",
      "If a message couldn't be emailed, every admin sees a banner in Roadie saying so, and Website, Forms shows why with a Resend button. The banner also counts new messages until you open Website, Forms. Messages that look like spam (more than 3 links, or a form filled in by a robot) are kept and marked Spam, and are not emailed.",
      "Until you connect an email provider, signups go to your fan list in Roadie.",
      "Kit: copy a v4 API key from Kit (Settings, Developer), paste it into Website, Forms, and press Connect Kit, then choose the Kit form signups go through. A signup on your website is then saved in Roadie and added to Kit at once, and the visitor is told to check their email: Kit emails the confirmation link from that form, and sends your newsletters. Keep the form's confirmation email on in Kit. Until a form is chosen, signups wait in Roadie. Unsubscribes, bounces and complaints in Kit show on the Email list page, and Website, Forms says when Kit last sent an update. Turn the fan list on first.",
      "The forms on your staging site are for trying things out: a staging signup saves nothing, and a staging contact message is real (it is kept and emailed).",
      "Another provider: paste its form's HTML embed code into Website, Forms, and publish. Signups then go straight to the provider and don't show in Roadie.",
    ].join("\n\n"),
    related: ["fans"],
  },
];
