import { z } from "zod";
import { entity, serverMask, id, via } from "./common";
import { PLATFORMS } from "@/lib/platforms";

/**
 * draft: being edited (its photos sit in Socials/Posts/DRAFT - <title>). scheduled: a draft that goes out by itself at scheduledAt
 * (still editable). publishing: going out now. posted. failed: at least one platform refused it; editable again.
 */
export const postStatus = z.enum(["draft", "scheduled", "publishing", "posted", "failed"]);
export type PostStatus = z.infer<typeof postStatus>;

/** Where the photo is centred in the crop: CSS object-position fractions on the upright photo. */
const Focus = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/** One photo or video of a post, from the band's Drive. A video (mimeType video/*) isn't cropped and has no alt text or focus. */
export const PostMedia = z.strictObject({
  driveFileId: z.string().min(1),
  mimeType: z.string(),
  /** The photo's Drive link ("Open in Drive"). */
  url: z.string().optional(),
  /** The file name when it was picked. */
  name: z.string().optional(),
  /** Size after EXIF rotation. */
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  /** A video's length and size, when Drive knows them: checked against Instagram's limits before posting. */
  durationMs: z.number().int().optional(),
  bytes: z.number().int().optional(),
  /** Drive's modifiedTime when picked; refreshed by posts.get. Signs the thumbnail, so an edited photo gets a new URL. */
  modifiedTime: z.string().optional(),
  alt: z.string().max(1000).optional(),
  /** Missing = { x: 0.5, y: 0.5 }. */
  focus: Focus.optional(),
  /** The inbox folder it came from: where taking it out of the draft sends it back. */
  from: z.strictObject({ folderId: z.string() }).optional(),
});
export type PostMedia = z.infer<typeof PostMedia>;

/**
 * How a post went on one platform. posted: it's there (TikTok: in the account's TikTok inbox, to finish in the app). failed: the
 * platform refused it. waiting: it has it but hadn't finished, or something passing went wrong: the next try carries on.
 */
const PlatformResult = z.strictObject({
  state: z.enum(["posted", "failed", "waiting"]),
  id: z.string().optional(),
  permalink: z.string().nullable().optional(),
  error: z.string().optional(),
  /** A person has to finish it in the app: it's in the TikTok inbox, or someone was emailed for Instagram. Gone once they say it's up. */
  finish: z.literal(true).optional(),
  /** When it went out there (ISO). */
  at: z.string().optional(),
  /** What the next try picks up (a video or publish id, a sealed upload address), and a hash of what it was made from. */
  resume: z.string().optional(),
  key: z.string().optional(),
});
export type PlatformResult = z.infer<typeof PlatformResult>;

/** Instagram and TikTok: post straight there, or notify a person who finishes it in the app (where songs are). */
export const PostModes = z.strictObject({ instagram: z.enum(["direct", "notify"]).optional(), tiktok: z.enum(["direct", "notify"]).optional() });

/** What TikTok makes a person choose before an app may post straight to a profile (posts.tiktokOptions says which are allowed). */
export const TiktokPost = z.strictObject({
  privacy: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]),
  comments: z.boolean(), duet: z.boolean(), stitch: z.boolean(),
  /** Commercial content: it promotes the band itself, or someone else who paid. */
  ownBrand: z.boolean(), paidPartnership: z.boolean(),
});
export type TiktokPost = z.infer<typeof TiktokPost>;

/** A caption of its own for a platform, in place of the post's. Instagram always takes the post's. */
export const PostCaptions = z.strictObject({ facebook: z.string().max(5000).optional(), youtube: z.string().max(5000).optional(), tiktok: z.string().max(4000).optional() });

/**
 * posts/{id}: one post for the band's Instagram, Facebook Page, YouTube and TikTok (targets), a single photo, a Reel (a single video) or a carousel of photos and videos (media.length),
 * from its draft to posted. A draft's photos sit
 * in its own folder in Socials/Posts (driveFolderId); Roadie alone keeps the status and the carousel order. Posts made by #49
 * have no title, aspect or driveFolderId until scripts/migrate-posts-49.ts moves them. Admins read; the server writes.
 */
export const Post = entity({
  artistId: id,
  /** The folder is "DRAFT - <title>", then "YYYY-MM-DD - <title>" once it's posted. */
  title: z.string().trim().min(1).max(100).optional(),
  caption: z.string().max(2200),
  /** Missing = "4:5". */
  aspect: z.enum(["4:5", "1:1"]).optional(),
  /** In carousel order. */
  media: z.array(PostMedia).min(1).max(10),
  /** The post's folder in Socials/Posts. */
  driveFolderId: z.string().optional(),
  status: postStatus,
  /** When it went out (ISO). */
  postedAt: z.string().optional(),
  /** Where it goes. Missing: every connected platform that can take it, except a post scheduled before there were others (Instagram). */
  targets: z.array(z.enum(PLATFORMS)).min(1).optional(),
  captions: PostCaptions.optional(),
  /** Missing: Instagram direct, TikTok notify (its inbox). */
  modes: PostModes.optional(),
  tiktokPost: TiktokPost.optional(),
  /** Who is emailed to finish it in Instagram (uid); missing: whoever posts or schedules it. */
  finisher: z.string().optional(),
  /** It's on Instagram. */
  instagram: z.strictObject({ mediaId: z.string(), permalink: z.string().nullable() }).optional(),
  /** Why it isn't on Instagram yet, when the post goes to other platforms too; or that a person was told to finish it there. */
  instagramTry: PlatformResult.optional(),
  facebook: PlatformResult.optional(),
  youtube: PlatformResult.optional(),
  tiktok: PlatformResult.optional(),
  /**
   * The Instagram containers a publish made and hadn't posted yet (a video still processing when the request ran out of
   * time): the next publish picks them up, unless the post has changed since (`key` is a hash of what they were made from).
   */
  pending: z.strictObject({ key: z.string(), creationId: z.string().optional(), children: z.array(z.string()).optional() }).optional(),
  /** When a scheduled post goes out (ISO); kept once it has gone out or failed, so the post says what it was set for. */
  scheduledAt: z.string().optional(),
  /** Who scheduled it (uid) and how: the scheduled publish runs as them, and a failure is emailed to them. */
  scheduledBy: z.string().optional(),
  scheduledVia: via.optional(),
  /** How many times the scheduler has tried it and been told to try again (a video still processing, a passing error). */
  scheduleTries: z.number().int().optional(),
  /** Why it failed, in the platforms' words. */
  error: z.string().optional(),
  /** Posted, but renaming its folder failed: posts.tidy tries again. */
  driveTidy: z.strictObject({ error: z.string() }).optional(),
  /** Where the post was asked for: the app, Roadie or MCP. */
  createdVia: via,
});
export const PostInput = Post.omit(serverMask);
export type Post = z.infer<typeof Post>;
