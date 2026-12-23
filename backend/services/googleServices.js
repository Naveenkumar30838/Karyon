import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { authorizedClient } from "../Routes/auth.js";
import { problem } from "../Middleware/auth.js";

const calendar = "https://www.googleapis.com/calendar/v3";

export async function workspace(user) {
  const client = await authorizedClient(user.id);

  async function request(url, data, method = data ? "POST" : "GET", headers = {}) {
    try {
      const result = await client.request({
        url,
        method,
        headers,
        data,
        timeout: 15000,
        retry: false,
      });
      return result.data;
    } catch (error) {
      if (
        [401, 403].includes(error.response?.status) ||
        error.response?.data?.error === "invalid_grant"
      ) {
        throw problem("Check Google permissions and sign in again.", 403);
      }
      if (error.response?.status === 412)
        throw problem("The event changed. Review a fresh invitation proposal.");
      if (error.response?.status < 500)
        throw problem("Google declined the request. Check the details and access.");
      throw problem("Google did not confirm the result. Check Google before retrying.", 502);
    }
  }

  async function readSheet(id, range) {
    const url =
      "https://sheets.googleapis.com/v4/spreadsheets/" +
      id +
      "/values/" +
      encodeURIComponent(range);
    const sheet = await request(url);
    return sheet.values || [];
  }

  async function busy(start, end) {
    const data = await request(calendar + "/freeBusy", {
      timeMin: start,
      timeMax: end,
      items: [{ id: "primary" }],
    });
    const result = data.calendars?.primary;
    if (!result?.busy || result.errors?.length) throw problem("Unable to verify availability.");
    return result.busy;
  }

  const eventsUrl = calendar + "/calendars/primary/events";
  async function eventsOn(day) {
    const params = new URLSearchParams({
      timeMin: day.toISO(),
      timeMax: day.plus({ days: 1 }).toISO(),
      singleEvents: "true",
      maxResults: "2500",
      eventTypes: "default",
    });
    const page = await request(eventsUrl + "?" + params);
    if (page.nextPageToken) throw problem("Too many events for this day. Check Google Calendar.");
    return page.items.filter(
      (event) =>
        event.organizer?.self &&
        event.start?.dateTime &&
        event.end?.dateTime &&
        event.summary &&
        !event.attendeesOmitted &&
        event.status !== "cancelled"
    );
  }

  async function inviteGuests(details) {
    const url = eventsUrl + "/" + encodeURIComponent(details.existing.id);
    const current = await request(url);
    if (
      current.etag !== details.existing.etag ||
      !current.organizer?.self ||
      current.attendeesOmitted ||
      current.status === "cancelled" ||
      Date.parse(current.end.dateTime) <= Date.now()
    ) {
      throw problem("The event changed or ended. Request a new invitation.");
    }
    const attendees = [...(current.attendees || []), ...details.guests.map((email) => ({ email }))];
    const updated = await request(url + "?sendUpdates=all", { attendees }, "PATCH", {
      "If-Match": current.etag,
    });
    return updated.id;
  }

  async function createEvent(details, id) {
    if (Date.parse(details.start) <= Date.now())
      throw problem("This time has passed. Choose another slot.");
    const blocks = await busy(details.start, details.end);
    if (
      blocks.some(
        (block) =>
          Date.parse(block.start) < Date.parse(details.end) &&
          Date.parse(block.end) > Date.parse(details.start)
      )
    )
      throw problem("Time is busy. Request a new slot.");

    const updates = details.guests.length ? "all" : "none";
    const event = await request(calendar + "/calendars/primary/events?sendUpdates=" + updates, {
      id: id.replaceAll("-", ""),
      summary: details.title,
      description: details.description,
      start: { dateTime: details.start },
      end: { dateTime: details.end },
      attendees: details.guests.map((email) => ({ email })),
    });
    return event.id;
  }

  async function saveDraft(details) {
    const message = new MailComposer({
      from: user.email,
      to: details.to,
      subject: details.subject,
      text: details.body,
    });
    const raw = (await message.compile().build()).toString("base64url");
    const draft = await request("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
      message: { raw },
    });
    return draft.id;
  }

  async function createTask(details) {
    const task = { title: details.title, notes: details.notes };
    if (details.due) task.due = details.due + "T00:00:00Z";
    return (await request("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks", task)).id;
  }

  async function write(kind, details, id) {
    if (kind === "draft") return saveDraft(details);
    if (kind === "task") return createTask(details);
    if (kind === "event") {
      if (details.existing) return inviteGuests(details);
      return createEvent(details, id);
    }
    throw problem("Unsupported action.");
  }

  return { readSheet, busy, write, eventsOn };
}
