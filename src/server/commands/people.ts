import { randomUUID } from "node:crypto";
import { readSite } from "../sites/store";
import { checkNewArtist } from "../usage";
import { noticeNewArtist } from "../newArtistNotice";
import { z } from "zod";
import { defineCommand } from "./types";
import { patchInput, idInput } from "./util";
import { db, run, type Doc, type Writer } from "../db";
import { adminAuth } from "../admin";
import { AppError } from "../errors";
import { systemCtx, type Ctx, type PersonCtx } from "../ctx";
import { assertClaimsFit, syncClaims } from "../session";
import { seedDefaultTemplates } from "../checklistTemplates";
import { ensureDefaultProject } from "./projects";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { Configuration, MusicianInput, ArtistInput, Membership, ArtistRole, TeamRole, TeamEmail, InstrumentList, OptionalEmail, cleanInstruments, sameInstrument, PEOPLE_MESSAGES, slug, slugForArtist, roleIn, mcpIn } from "@/schema";

/** People commands act on the artist the caller is working in. */
const artistOfCtx = (ctx: Ctx): string => ctx.artistId;
export const memberships = (u: Doc | null | undefined) => ((u?.artists ?? []) as Membership[]);
/**
 * Set this artist's membership (adding it if missing), keeping its musician link. AI access is stored on the membership, written
 * for admins only (members and "ai" carry none). `musicianId`: undefined keeps the link, null drops it, a string sets it.
 */
export const withRole = (ms: Membership[], artistId: string, role: ArtistRole, mcp = false, musicianId?: string | null): Membership[] => {
  const prev = ms.find((m) => m.artistId === artistId)?.musicianId;
  const mid = musicianId === undefined ? prev : musicianId ?? undefined;
  const entry: Membership = { artistId, role, ...(role === "admin" ? { mcpAccess: mcp } : {}), ...(mid ? { musicianId: mid } : {}) };
  return ms.some((m) => m.artistId === artistId) ? ms.map((m) => (m.artistId === artistId ? entry : m)) : [...ms, entry];
};

const MSG = {
  lastAdmin: "Roadie needs at least one Admin",
  lastBandMember: "The band needs at least one Band Member",
  ownTeam: "You can't remove your own Team access",
  demoteSelf: "You can't demote yourself",
} as const;

/** The people in this artist (live users only): server `users` lists are scoped by `artistIds` (tenancy plan D3). */
export async function usersOf(w: Writer, artistId: string): Promise<Doc[]> {
  return (await w.query("users", (q) => q.where("artistIds", "array-contains", artistId))).filter((u) => !u.deletedAt && roleIn(u, artistId));
}
/** This person's musician in this artist (their membership's). */
export const musicianIn = (u: Doc | null | undefined, artistId: string) => memberships(u).find((m) => m.artistId === artistId)?.musicianId;
/** Admins of this artist (live users only). */
async function adminsOf(w: Writer, artistId: string): Promise<Doc[]> {
  return (await usersOf(w, artistId)).filter((u) => roleIn(u, artistId) === "admin");
}
/** Band Members who are still in the band: not archived and active. */
async function bandOf(w: Writer): Promise<Doc[]> {
  return (await w.query("musicians")).filter((m) => !m.deletedAt && !m.archivedAt && m.active !== false);
}
const mcpIssue = () => new AppError("invalid_input", PEOPLE_MESSAGES.mcpAccess, 400, [{ path: ["mcpAccess"], message: PEOPLE_MESSAGES.mcpAccess }]);

/**
 * Take this artist's Team access away from a user (guards included). The login is soft-deleted once they belong to no
 * artist. Returns true when the login was deleted (the caller unlinks the musician).
 */
async function dropTeam(ctx: Ctx, w: Writer, user: Doc, artistId: string): Promise<boolean> {
  if (user.id === ctx.uid) throw new AppError("forbidden", MSG.ownTeam, 403);
  if (roleIn(user, artistId) === "admin" && (await adminsOf(w, artistId)).every((a) => a.id === user.id)) throw new AppError("forbidden", MSG.lastAdmin, 409);
  const rest = memberships(user).filter((m) => m.artistId !== artistId);
  if (rest.length) { await w.update("users", user.id, { artists: rest }); return false; }
  await w.softDelete("users", user.id);
  return true;
}
/** The live login in this artist linked to a musician (by either side of the link). */
async function userOfMusician(w: Writer, m: Doc): Promise<Doc | null> {
  const artistId = w.ctx.artistId;
  if (m.userId) { const u = await w.get("users", m.userId as string); if (u && !u.deletedAt && roleIn(u, artistId)) return u; }
  return (await usersOf(w, artistId)).find((u) => musicianIn(u, artistId) === m.id) ?? null;
}
async function liveMusician(w: Writer, id: string): Promise<Doc> {
  const m = await w.get("musicians", id);
  if (!m || m.deletedAt) throw new AppError("not_found", "Musician not found", 404);
  return m;
}
/** New claims; sign-in is revoked only when their last membership went (a person in another artist stays signed in there). */
async function afterTeamChange(uid: string, gone = true) {
  await syncClaims(uid);
  if (gone) await adminAuth().revokeRefreshTokens(uid);
}

const personName = z.string().trim().min(1, PEOPLE_MESSAGES.name);

export const usersAdd = defineCommand({
  name: "users.add",
  roles: ["admin"],
  description: "Give a person Team access to this artist (role admin, or member shown as Standard; AI access only for admins). Someone already in another artist gets an invite instead (returns {invited: true}); they join when they accept it. Link an existing Band Member with musicianId, or pass musician to make them a Band Member at the same time.",
  input: z.strictObject({
    email: TeamEmail,
    name: personName,
    role: TeamRole,
    mcpAccess: z.boolean().default(false),
    musicianId: z.string().optional(),
    /** Also make them a band member: a new musician record linked to this login. */
    musician: z.strictObject({ instruments: InstrumentList }).optional(),
  }).superRefine((i, ctx) => {
    if (i.musicianId && i.musician) ctx.addIssue({ code: "custom", path: ["musician"], message: "Pass musicianId or musician, not both" });
    if (i.mcpAccess && i.role !== "admin") ctx.addIssue({ code: "custom", path: ["mcpAccess"], message: PEOPLE_MESSAGES.mcpAccess });
  }),
  async run(ctx, input) {
    const artistId = artistOfCtx(ctx);
    const auth = adminAuth();
    let uid: string;
    try {
      uid = (await auth.getUserByEmail(input.email)).uid;
    } catch {
      uid = (await auth.createUser({ email: input.email, displayName: input.name, emailVerified: true })).uid;
    }
    const out = await run(ctx, async (w): Promise<{ id: string; musicianId?: string; invited?: true }> => {
      const dupes = await w.query("users", (q) => q.where("email", "==", input.email));
      if (dupes.some((d) => d.id !== uid)) throw new AppError("duplicate", "That email is already a user", 409);
      let linked: Doc | null = null;
      if (input.musicianId) {
        linked = await w.get("musicians", input.musicianId);
        if (!linked || linked.deletedAt) throw new AppError("not_found", "Musician not found", 404);
        if (linked.archivedAt) throw new AppError("conflict", `${linked.name} is archived. Restore them first`, 409);
        if (linked.userId && linked.userId !== uid) throw new AppError("conflict", "That musician already has a login", 409);
      }
      const existing = await w.get("users", uid);
      const live = existing && !existing.deletedAt ? existing : null;
      if (live && roleIn(live, artistId)) throw new AppError("duplicate", "That email is already a user", 409);
      const mcpAccess = input.role === "admin" && input.mcpAccess;
      if (live && memberships(live).length) {
        // Already in another artist: they join only when they accept (tenancy plan Q2-A). Until then this artist sees the invite only.
        if ((await w.query("invites", (q) => q.where("email", "==", input.email).limit(1))).length) throw new AppError("duplicate", "That person is already invited", 409);
        const inv = await w.create("invites", {
          email: input.email, name: input.name, role: input.role, ...(mcpAccess ? { mcpAccess } : {}), invitedBy: ctx.uid,
          ...(input.musician ? { musician: { instruments: input.musician.instruments } } : input.musicianId ? { musician: { musicianId: input.musicianId } } : {}),
        });
        return { id: inv.id, invited: true as const };
      }
      const musicianId = input.musician
        ? (await w.create("musicians", { name: input.name, email: input.email, instruments: input.musician.instruments, active: true, userId: uid })).id
        : input.musicianId;
      assertClaimsFit({ ...(live ?? {}), artists: withRole(memberships(live), artistId, input.role, mcpAccess, musicianId) });
      if (input.musicianId) await w.update("musicians", input.musicianId, { userId: uid, ...(linked?.email ? {} : { email: input.email }) });
      if (live) {
        await w.update("users", uid, { artists: withRole(memberships(live), artistId, input.role, mcpAccess, musicianId) });
      } else {
        const doc = { email: input.email, name: input.name, artists: withRole([], artistId, input.role, mcpAccess, musicianId) };
        if (existing?.deletedAt) {
          await w.restore("users", uid);
          await w.update("users", uid, doc);
        } else {
          await w.create("users", doc, { id: uid });
        }
      }
      return { id: uid, ...(musicianId ? { musicianId } : {}) };
    });
    if (out.invited) return out;
    await syncClaims(uid);
    return out;
  },
});

const userPatch = z.strictObject({ name: personName, role: TeamRole, mcpAccess: z.boolean().optional(), musicianId: Membership.shape.musicianId });

export const usersUpdate = defineCommand({
  name: "users.update",
  roles: ["admin"],
  description: "Change a person's name, Team role in this artist (admin, or member shown as Standard), AI access (admins only; demoting an admin clears it), or Band Member link.",
  input: patchInput(userPatch),
  async run(ctx, { id, patch }) {
    const artistId = artistOfCtx(ctx);
    if (id === ctx.uid && patch.role && patch.role !== "admin") throw new AppError("forbidden", MSG.demoteSelf, 403);
    if (patch.role === null) throw new AppError("invalid_input", "Role can't be cleared; remove the person instead", 400);
    const out = await run(ctx, async (w) => {
      const before = await w.get("users", id);
      if (!before || before.deletedAt || !roleIn(before, artistId)) throw new AppError("not_found", "User not found", 404);
      const { role, mcpAccess: wantMcp, ...rest } = patch;
      const current = roleIn(before, artistId);
      const effective = (role as ArtistRole | undefined) ?? current;
      if (current === "admin" && effective !== "admin" && (await adminsOf(w, artistId)).every((a) => a.id === id)) throw new AppError("forbidden", MSG.lastAdmin, 409);
      const { musicianId: mid, name, ...others } = rest as { musicianId?: string | null; name?: string };
      void others;
      // A person in several artists: their name is theirs (me.*); this artist changes only its own membership.
      const next: Record<string, unknown> = name !== undefined && memberships(before).length <= 1 ? { name } : {};
      if (effective === "member" && wantMcp === true) throw mcpIssue();
      const was = musicianIn(before, artistId);
      if (mid !== undefined && mid !== (was ?? null)) {
        if (was) await w.update("musicians", was, { userId: null });
        if (mid) await w.update("musicians", mid, { userId: id });
      }
      // AI access and the musician link live on this artist's membership only; other artists' memberships are left as they are.
      if (effective !== "ai" && (role || wantMcp !== undefined || mid !== undefined)) {
        next.artists = withRole(memberships(before), artistId, effective as ArtistRole, effective === "admin" && !!(wantMcp ?? mcpIn(before, artistId)), mid);
      }
      const res = await w.update("users", id, next);
      return { res };
    });
    await syncClaims(id);
    if (patch.role) await adminAuth().revokeRefreshTokens(id);
    return { id, changed: out.res.changed };
  },
});

export const usersRemove = defineCommand({
  name: "users.remove",
  roles: ["admin"],
  description: "Remove Team access: take a person out of this artist. Their Band Member record stays (with its email) so access can be given again. Their login is deleted once they belong to no artist. Refused for yourself and for the last Admin.",
  input: idInput,
  async run(ctx, { id }) {
    const artistId = artistOfCtx(ctx);
    const gone = await run(ctx, async (w) => {
      const u = await w.get("users", id);
      if (!u || u.deletedAt || !roleIn(u, artistId)) throw new AppError("not_found", "User not found", 404);
      const mid = musicianIn(u, artistId);
      const deleted = await dropTeam(ctx, w, u, artistId);
      if (deleted && mid) await w.update("musicians", mid, { userId: null });
      return deleted;
    });
    await afterTeamChange(id, gone);
    return { id };
  },
});

export const usersAddToBand = defineCommand({
  name: "users.addToBand",
  roles: ["admin"],
  description: "Add a person who already has a sign-in (Team) to the band: id is their userId from people.list (shown with a userId but not inBand). Un-archives their linked musician record (with these instruments) if they have one, otherwise creates and links one. Changes no access.",
  input: z.strictObject({ id: z.string().min(1), instruments: InstrumentList }),
  async run(ctx, { id, instruments }) {
    const artistId = artistOfCtx(ctx);
    return run(ctx, async (w) => {
      const u = await w.get("users", id);
      if (!u || u.deletedAt || !roleIn(u, artistId)) throw new AppError("not_found", "User not found", 404);
      const mid = musicianIn(u, artistId);
      const m = mid ? await w.get("musicians", mid) : null;
      if (m && !m.deletedAt) {
        if (!m.archivedAt && m.active !== false) throw new AppError("conflict", `${m.name} is already in the band`, 409);
        await w.update("musicians", m.id, { archivedAt: null, active: true, instruments, userId: id });
        return { id, musicianId: m.id };
      }
      const created = await w.create("musicians", { name: u.name, email: u.email, instruments, active: true, userId: id });
      await w.update("users", id, { artists: withRole(memberships(u), artistId, roleIn(u, artistId) as ArtistRole, mcpIn(u, artistId), created.id) });
      return { id, musicianId: created.id };
    });
  },
});

const musicianFields = MusicianInput.omit({ artistId: true, userId: true, archivedAt: true }).extend({
  name: personName,
  instruments: InstrumentList,
  email: OptionalEmail.optional(),
});

export const musiciansCreate = defineCommand({
  name: "musicians.create",
  roles: ["admin"],
  description: "Add a Band Member (member or sub) with at least one instrument. Search first (search, kind musician) so you don't duplicate someone. If the person already has a sign-in (people.list shows them with a userId but not inBand), use users.addToBand instead. Invites and sign-in access are done on the People page.",
  input: musicianFields.extend({ active: z.boolean().default(true) }),
  run: (ctx, input) => db.create(ctx, "musicians", input),
});
export const musiciansUpdate = defineCommand({
  name: "musicians.update",
  roles: ["admin"],
  description: "Edit a Band Member (name, instruments, email, phone, pay handle). instruments replaces the whole list, so read the person first to add one. For someone with a sign-in, their sign-in name and email are managed on the People page. Suggest a readable phone format, e.g. 555-123-4567. Archive and restore have their own commands.",
  input: patchInput(musicianFields),
  run: (ctx, { id, patch }) => db.update(ctx, "musicians", id, patch as Record<string, unknown>),
});

export const musiciansRenameInstrument = defineCommand({
  name: "musicians.renameInstrument",
  roles: ["admin"],
  description: "Rename one of a Band Member's instruments (from → to, matched ignoring case). Unlike musicians.update, it also renames it in every song's parts and every setlist's and template's who-plays overrides, so nothing loses its part. Renaming to an instrument they already have merges the two.",
  input: z.strictObject({ id: z.string().min(1), from: z.string().trim().min(1), to: z.string().trim().min(1) }),
  run: (ctx, { id, from, to }) => run(ctx, async (w) => {
    const m = await liveMusician(w, id);
    const list = (m.instruments ?? []) as string[];
    if (!list.some((i) => sameInstrument(i, from))) throw new AppError("invalid_input", `${m.name} has no instrument ${from} (their instruments: ${list.join(", ")})`, 400);
    const renamed = cleanInstruments(list.map((i) => (sameInstrument(i, from) ? to : i)));
    const swap = (xs: string[]) => cleanInstruments(xs.map((i) => (sameInstrument(i, from) ? to : i)));
    const fix = (ps: unknown) => {
      const parts = (ps ?? []) as { musicianId: string; instruments: string[] }[];
      let hit = false;
      const next = parts.map((p) => (p.musicianId === id && p.instruments.some((i) => sameInstrument(i, from)) ? (hit = true, { ...p, instruments: swap(p.instruments) }) : p));
      return hit ? next : null;
    };
    if (list.join("\n") !== renamed.join("\n")) await w.update("musicians", id, { instruments: renamed });
    let songs = 0, lists = 0;
    for (const s of await w.query("songs")) {
      const next = fix(s.parts);
      if (next) { await w.update("songs", s.id, { parts: next }); songs++; }
    }
    for (const kind of ["setlists", "setlistTemplates"] as const) {
      for (const sl of await w.query(kind)) {
        let hit = false;
        const items = ((sl.items ?? []) as Record<string, unknown>[]).map((it) => {
          const next = it.plays ? fix(it.plays) : null;
          if (!next) return it;
          hit = true;
          return { ...it, plays: next };
        });
        if (hit) { await w.update(kind, sl.id, { items }); lists++; }
      }
    }
    return { id, instruments: renamed, songs, setlists: lists };
  }),
});

/** Archive-like writes shared by musicians.archive / removeFromBand. dropTeamAccess also removes their Team access. */
async function leaveBand(ctx: Ctx, id: string, dropTeamAccess: boolean) {
  const artistId = artistOfCtx(ctx);
  const out = await run(ctx, async (w) => {
    const m = await liveMusician(w, id);
    const user = dropTeamAccess ? await userOfMusician(w, m) : null;
    const team = user && roleIn(user, artistId) ? user : null;
    const archiving = !m.archivedAt;
    if (archiving && !(await bandOf(w)).some((x) => x.id !== id)) throw new AppError("forbidden", MSG.lastBandMember, 409);
    const unlink = team ? await dropTeam(ctx, w, team, artistId) : false;
    if (!archiving && !unlink) return { changed: false, uid: team?.id, gone: false };
    await w.update("musicians", id, { ...(archiving ? { archivedAt: new Date(), active: false } : {}), ...(unlink ? { userId: null } : {}) });
    return { changed: true, uid: team?.id, gone: unlink };
  });
  if (out.uid) await afterTeamChange(out.uid, out.gone);
  return { id, changed: out.changed };
}

export const musiciansArchive = defineCommand({
  name: "musicians.archive",
  roles: ["admin"],
  description: "Archive a person: they leave the band and lose this artist's Team access. They stay on past shows and pay by name. Refused for yourself, the last Admin, and the last Band Member.",
  input: idInput,
  run: (ctx, { id }) => leaveBand(ctx, id, true),
});
export const musiciansRemoveFromBand = defineCommand({
  name: "musicians.removeFromBand",
  roles: ["admin"],
  description: "Remove a person from the band (archives their Band Member record) but keep their Team access. Refused for the last Band Member.",
  input: idInput,
  run: (ctx, { id }) => leaveBand(ctx, id, false),
});
export const musiciansRestore = defineCommand({
  name: "musicians.restore",
  roles: ["admin"],
  description: "Bring an archived person back into the band. Does not give Team access back.",
  input: idInput,
  run: (ctx, { id }) => run(ctx, async (w) => {
    await liveMusician(w, id);
    return w.update("musicians", id, { archivedAt: null, active: true });
  }),
});
/** Kept for older callers: musicians are never deleted, so this archives (same as musicians.archive). */
export const musiciansRemove = defineCommand({
  name: "musicians.remove",
  roles: ["admin"],
  description: "Archive a person (same as musicians.archive). Musicians are never deleted.",
  input: idInput,
  run: (ctx, { id }) => leaveBand(ctx, id, true),
});

const ConfigIn = Configuration.extend({ id: z.string().optional() });
const withConfigIds = <T extends { configurations?: z.infer<typeof ConfigIn>[] | null }>(x: T) => {
  if (!x.configurations) return x;
  const used = new Set<string>();
  const configurations = x.configurations.map((c) => {
    let id = c.id || slug(c.name) || "config";
    while (used.has(id)) id += "-2";
    used.add(id);
    return { ...c, id };
  });
  return { ...x, configurations };
};
// songFields and showFields have their own commands: a plain patch could drop a field and leave its values behind on songs.
const ArtistIn = ArtistInput.omit({ songFields: true, showFields: true, google: true, bookingMail: true, driveFolderId: true, rehearsalFolderId: true, shortcutUrl: true, chartsFolderId: true, demosFolderId: true, songwritingFolderId: true, postFoldersId: true, calendar: true }).extend({ configurations: z.array(ConfigIn) });

/** Slugs are unique across artists (they are the URL: /artists/{slug}). Checked inside the write. */
export async function requireFreeSlug(w: Writer<Ctx | PersonCtx>, value: string, self?: string) {
  const taken = (await w.system(() => w.query("artists", (q) => q.where("slug", "==", value), { includeDeleted: true }))).filter((a) => a.id !== self);
  if (taken.length) throw new AppError("slug_taken", `Another artist already uses "${value}"`, 409, [{ path: "slug", message: "Already taken" }]);
}
/** The first free slug for a name: "nora-quill", then "nora-quill-2"... */
export async function freeSlugFor(w: Writer<Ctx | PersonCtx>, name: string) {
  const base = slugForArtist(name);
  for (let n = 1; ; n++) {
    const s = n === 1 ? base : `${base}-${n}`;
    if (!(await w.system(() => w.query("artists", (q) => q.where("slug", "==", s), { includeDeleted: true }))).length) return s;
  }
}

/**
 * Create an artist (checked or generated slug, starting checklist templates) and make `uid` its admin when they have a live
 * users doc. Inside the caller's write unit; the caller runs `syncClaims(uid)` afterwards when `joined`. Shared by
 * artists.create and the sign-up route (src/server/signUp.ts).
 */
export async function createArtistFor(w: Writer<Ctx | PersonCtx>, uid: string, input: Record<string, unknown> & { name: string; slug?: string; timeZone?: string }) {
  const me = await w.get("users", uid);
  // Their claims must still fit with one more artist (an auto-id is 20 characters), checked before anything is written.
  if (me && !me.deletedAt) assertClaimsFit({ ...me, artists: withRole(memberships(me), "x".repeat(20), "admin") });
  if (input.slug) await requireFreeSlug(w, input.slug);
  const slugValue = input.slug ?? (await freeSlugFor(w, input.name));
  // The artist doc through the system view (no ctx has it yet), then its starting records through a Writer bound to it.
  const r = await w.system(() => w.create("artists", withConfigIds({ ...input, slug: slugValue, timeZone: input.timeZone ?? DEFAULT_TIME_ZONE } as { configurations?: z.infer<typeof ConfigIn>[] | null })));
  const there = w.forArtist(r.id);
  await seedDefaultTemplates(there, r.id);
  await ensureDefaultProject(there, r.id); // the "General" project, so Money in / Money out can save before any other project exists
  if (me && !me.deletedAt) await w.update("users", uid, { artists: withRole(memberships(me), r.id, "admin") });
  return { ...r, slug: slugValue, joined: !!(me && !me.deletedAt) };
}

export const artistsCreate = defineCommand({
  name: "artists.create",
  roles: ["admin"],
  description: "Create an artist (who gets billed) with its configurations. slug (the URL name) defaults to one made from the name. The person creating it becomes its admin. It starts with the checklist templates Promo and Follow Up and a default money project, General.",
  input: ArtistIn.extend({
    slug: ArtistInput.shape.slug.optional(),
    /** The artist's IANA time zone; missing = America/Denver (createArtistFor). */
    timeZone: ArtistInput.shape.timeZone.optional(),
    links: ArtistInput.shape.links.default({}),
    driveFolderId: z.string().default(""),
  }),
  async run(ctx, input) {
    // From inside an artist, but the new artist is the person's own: the same steps sign-up takes, as a PersonCtx.
    const me = await db.get(ctx, "users", ctx.uid);
    const person: PersonCtx = { person: true, uid: ctx.uid, email: (me?.email as string | undefined) ?? "", via: ctx.via, runId: ctx.runId, ...(ctx.now ? { now: ctx.now } : {}) };
    // The same caps as sign-up (signUpOpen, per day, per person), so neither path gets around the other.
    await checkNewArtist(person);
    const out = await run(person, async (w) => createArtistFor(w, ctx.uid, input));
    if (out.joined) await syncClaims(ctx.uid);
    // After the commit; never throws (it logs its own failures).
    await noticeNewArtist({ artistId: out.id, creatorUid: ctx.uid, via: "artists.create" });
    return { id: out.id, merged: out.merged, slug: out.slug };
  },
});
export const artistsUpdate = defineCommand({
  name: "artists.update",
  roles: ["admin"],
  description: "Edit this artist: name, slug (its URL name, unique), configurations (name, billingName, musicianIds), links, genres (what the band plays, lowercase strings; null clears), homeTown (the band's home town, {city, state} like {city: \"Boulder\", state: \"CO\"}, which festivals are scored by distance from; null clears; never a person's address), signalGroupUrl, paymentUrl (Venmo link or @handle), features ({fans, merch} on/off), listWording (the fan list opt-in line), publicName (the name on the public fan page; null = the artist name), merchItems (the whole merch price list in order: [{id, name, priceCents}]; a new item needs a new short id), fanPageStyle ({theme: auto|light|dark, look: classic|stage (stage = dark band with coloured stage lights and a tape-label name, like the Welcome screens), accent: \"#rrggbb\"}), fanLinks (the fan page's own links in order: [{id, name, url}]), logo ({dataUrl} image shown instead of the name on the fan page; null removes it), hideTips (true hides the fan page's Leave a tip button; null shows it), expenseProjects (each person's default project for their own expenses, the whole list: [{userId, projectId}]; a person left out gets the default project).",
  input: patchInput(ArtistIn),
  run: async (ctx, { id, patch }) => {
    // From a chat, an artist with a website changes links through site.links.update (checked addresses), and the fan list,
    // which decides what the site's signup does, in the app.
    if (ctx.via === "assistant" && ("links" in patch || "features" in patch) && (await readSite(ctx.artistId))) {
      throw new AppError("forbidden", "This band has a website in Roadie: change links with site.links.update; features are changed on the Settings page.", 403);
    }
    return run(ctx, async (w) => {
    if (id !== ctx.artistId) throw new AppError("forbidden", "You can only edit the artist you're working in", 403);
    if (typeof patch.slug === "string") await requireFreeSlug(w, patch.slug, id);
    return w.update("artists", id, withConfigIds(patch as { configurations?: z.infer<typeof ConfigIn>[] | null }) as Record<string, unknown>);
    });
  },
});

// ---------- custom fields (artist-defined label/value pairs on songs and on shows) ----------

type FieldDef = { id: string; label: string; inTable?: boolean; inSetlists?: boolean; setlistLabel?: string; description?: string };
type Kind = { noun: "song" | "show"; defs: "songFields" | "showFields"; coll: "songs" | "shows" };
const SONG: Kind = { noun: "song", defs: "songFields", coll: "songs" };
const SHOW: Kind = { noun: "show", defs: "showFields", coll: "shows" };
/** The artist this call is for, with its field definitions of this kind. */
async function fieldsOf(w: Writer, k: Kind, artistId: string) {
  if (artistId !== w.ctx.artistId) throw new AppError("forbidden", "You can only edit the artist you're working in", 403);
  const a = await w.get("artists", artistId);
  if (!a || a.deletedAt) throw new AppError("not_found", "Artist not found", 404);
  return (a[k.defs] ?? []) as FieldDef[];
}
const labelIn = z.string().trim().min(1);
/** A field's one-line description; blank means none. */
const descriptionIn = z.string().trim().max(300);
const Noun = (k: Kind) => k.noun[0].toUpperCase() + k.noun.slice(1);

/** The five commands for one kind of field. Songs and shows work the same; only the definitions' home and the records holding values differ. */
function fieldCommands(k: Kind) {
  const n = k.noun, N = Noun(k);
  const add = defineCommand({
    name: `artists.add${N}Field`, roles: ["admin"],
    description: `Add a custom field every ${n} of this artist can have a value for (e.g. ${n === "song" ? "\"Capo\", \"Tuning\"" : "\"Parking\", \"Hotel\""}). Goes at the end. Returns the new field's id. description (optional) says in one line what the field holds; Roadie and the band read it.`,
    input: z.strictObject({ id: z.string().min(1), label: labelIn, description: descriptionIn.optional() }),
    run: (ctx, i) => run(ctx, async (w) => {
      const fields = await fieldsOf(w, k, i.id);
      const fieldId = randomUUID().slice(0, 8);
      await w.update("artists", i.id, { [k.defs]: [...fields, { id: fieldId, label: i.label, ...(i.description ? { description: i.description } : {}) }] });
      return { id: i.id, fieldId };
    }),
  });
  const update = defineCommand({
    name: `artists.update${N}Field`, roles: ["admin"],
    description: `Rename a ${n} field and/or change its description (one line saying what the field holds; "" removes it)${n === "song" ? ' and/or its setlistLabel (a shorter name printed on setlists, "Capo" for "Capo (Eb)"; "" removes it)' : ""}. Give at least one; one left out stays as it is. ${N}s keep their values.`,
    input: z.strictObject({ id: z.string().min(1), fieldId: z.string().min(1), label: labelIn.optional(), description: descriptionIn.optional(), ...(n === "song" ? { setlistLabel: z.string().trim().max(40).optional() } : {}) })
      .refine((i) => i.label !== undefined || i.description !== undefined || (i as { setlistLabel?: string }).setlistLabel !== undefined, "Give a label, a description, or both"),
    run: (ctx, i) => run(ctx, async (w) => {
      const fields = await fieldsOf(w, k, i.id);
      if (!fields.some((f) => f.id === i.fieldId)) throw new AppError("not_found", `No such ${n} field`, 404);
      const set = (f: FieldDef): FieldDef => {
        const { description: _, setlistLabel: __, ...rest } = f;
        const description = i.description === undefined ? f.description : i.description;
        const sl = (i as { setlistLabel?: string }).setlistLabel;
        const setlistLabel = sl === undefined ? f.setlistLabel : sl;
        return { ...rest, label: i.label ?? f.label, ...(description ? { description } : {}), ...(setlistLabel ? { setlistLabel } : {}) };
      };
      return w.update("artists", i.id, { [k.defs]: fields.map((f) => (f.id === i.fieldId ? set(f) : f)) });
    }),
  });
  const remove = defineCommand({
    name: `artists.remove${N}Field`, roles: ["admin"],
    description: `Delete a ${n} field and every ${n}'s value for it (not undoable by re-adding the field).`,
    input: z.strictObject({ id: z.string().min(1), fieldId: z.string().min(1) }),
    run: (ctx, i) => run(ctx, async (w) => {
      const fields = await fieldsOf(w, k, i.id);
      if (!fields.some((f) => f.id === i.fieldId)) throw new AppError("not_found", `No such ${n} field`, 404);
      // Same transaction as the definition going away, so no record keeps a value for a field that no longer exists.
      const holders = (await w.query(k.coll)).filter((s) => ((s.fields ?? []) as { fieldId: string }[]).some((v) => v.fieldId === i.fieldId));
      for (const s of holders) await w.update(k.coll, s.id, { fields: (s.fields as { fieldId: string }[]).filter((v) => v.fieldId !== i.fieldId) });
      await w.update("artists", i.id, { [k.defs]: fields.filter((f) => f.id !== i.fieldId) });
      return { id: i.id, [`${n}sCleared`]: holders.length } as { id: string } & Record<string, number | string>;
    }),
  });
  const reorder = defineCommand({
    name: `artists.reorder${N}Fields`, roles: ["admin"],
    description: `Put the artist's ${n} fields in this order: fieldIds is every field's id, once.`,
    input: z.strictObject({ id: z.string().min(1), fieldIds: z.array(z.string().min(1)) }),
    run: (ctx, i) => run(ctx, async (w) => {
      const fields = await fieldsOf(w, k, i.id);
      const same = i.fieldIds.length === fields.length && new Set(i.fieldIds).size === fields.length && fields.every((f) => i.fieldIds.includes(f.id));
      if (!same) throw new AppError("invalid_input", `Give every ${n} field once (someone may have just added or deleted one)`, 409);
      return w.update("artists", i.id, { [k.defs]: i.fieldIds.map((fid) => fields.find((f) => f.id === fid)!) });
    }),
  });
  const column = defineCommand({
    name: `artists.set${N}FieldInTable`, roles: ["admin"],
    description: `Show (inTable true) or hide (false) a ${n} field as a column in the ${N}s list table. The field and its values stay either way.`,
    input: z.strictObject({ id: z.string().min(1), fieldId: z.string().min(1), inTable: z.boolean() }),
    run: (ctx, i) => run(ctx, async (w) => {
      const fields = await fieldsOf(w, k, i.id);
      if (!fields.some((f) => f.id === i.fieldId)) throw new AppError("not_found", `No such ${n} field`, 404);
      // Off is stored as no key, like a field that was never put in the table.
      const set = (f: FieldDef) => { const { inTable: _, ...rest } = f; return i.inTable ? { ...rest, inTable: true } : rest; };
      return w.update("artists", i.id, { [k.defs]: fields.map((f) => (f.id === i.fieldId ? set(f) : f)) });
    }),
  });
  return [add, update, remove, reorder, column] as const;
}
const [artistsAddSongField, artistsUpdateSongField, artistsRemoveSongField, artistsReorderSongFields, artistsSetSongFieldInTable] = fieldCommands(SONG);
/** Song fields only: whether the setlist Print dialog offers the field. */
const artistsSetSongFieldInSetlists = defineCommand({
  name: "artists.setSongFieldInSetlists", roles: ["admin"],
  description: "Offer (inSetlists true) or stop offering (false) a song field as an extra field in the setlist Print dialog. The field and its values stay either way.",
  input: z.strictObject({ id: z.string().min(1), fieldId: z.string().min(1), inSetlists: z.boolean() }),
  run: (ctx, i) => run(ctx, async (w) => {
    const fields = await fieldsOf(w, SONG, i.id);
    if (!fields.some((f) => f.id === i.fieldId)) throw new AppError("not_found", "No such song field", 404);
    // Off is stored as no key, like a field that was never turned on.
    const set = (f: FieldDef) => { const { inSetlists: _, ...rest } = f; return i.inSetlists ? { ...rest, inSetlists: true } : rest; };
    return w.update("artists", i.id, { songFields: fields.map((f) => (f.id === i.fieldId ? set(f) : f)) });
  }),
});
const [artistsAddShowField, artistsUpdateShowField, artistsRemoveShowField, artistsReorderShowFields, artistsSetShowFieldInTable] = fieldCommands(SHOW);

/** Everyone for this artist, as the People page shows them: Team users (with their linked musician), then musicians with no Team access. Mirrors derivePeople in components/people/shared.tsx (a client module). */
export const peopleList = defineCommand({
  name: "people.list", roles: ["admin"], input: z.strictObject({}),
  description: "Read-only: everyone for this artist, as [{userId, musicianId, name, email, role (admin, member or null), mcpAccess, inBand, archived}]. Shows who has a sign-in (Team: userId set), who's an admin, who has AI access, and who's in the band. Changing access is done by the person on the People page.",
  async run(ctx) {
    const artistId = artistOfCtx(ctx);
    const [users, musicians] = (await Promise.all([db.list(ctx, "users", (q) => q.where("artistIds", "array-contains", artistId)), db.list(ctx, "musicians")])).map((rows) => rows.filter((d) => !d.deletedAt));
    const team = users.filter((u) => { const r = roleIn(u, artistId); return r === "admin" || r === "member"; });
    const teamIds = new Set(team.map((u) => u.id));
    const used = new Set<string>();
    const people: { userId: string | null; musicianId: string | null; name: string; email: string; role: "admin" | "member" | null; mcpAccess: boolean; inBand: boolean; archived: boolean }[] = [];
    for (const u of team) {
      const m = musicians.find((x) => x.id === musicianIn(u, artistId)) ?? musicians.find((x) => x.userId === u.id);
      if (m) used.add(m.id);
      const role = roleIn(u, artistId) as "admin" | "member";
      people.push({ userId: u.id, musicianId: m?.id ?? null, name: (u.name as string) || (m?.name as string) || (u.email as string) || "", email: (u.email as string) ?? "", role, mcpAccess: role === "admin" && mcpIn(u, artistId), inBand: !!m && !m.archivedAt, archived: false });
    }
    for (const m of musicians) {
      if (used.has(m.id) || (m.userId && teamIds.has(m.userId as string))) continue;
      people.push({ userId: null, musicianId: m.id, name: m.name as string, email: (m.email as string) ?? "", role: null, mcpAccess: false, inBand: !m.archivedAt, archived: !!m.archivedAt });
    }
    people.sort((a, b) => a.name.localeCompare(b.name));
    return { people };
  },
});

export const peopleCommands = [
  peopleList, usersAdd, usersUpdate, usersRemove, usersAddToBand, musiciansCreate, musiciansUpdate, musiciansRenameInstrument, musiciansArchive, musiciansRemoveFromBand, musiciansRestore, musiciansRemove, artistsCreate, artistsUpdate,
  artistsAddSongField, artistsUpdateSongField, artistsRemoveSongField, artistsReorderSongFields, artistsSetSongFieldInTable, artistsSetSongFieldInSetlists,
  artistsAddShowField, artistsUpdateShowField, artistsRemoveShowField, artistsReorderShowFields, artistsSetShowFieldInTable,
];
