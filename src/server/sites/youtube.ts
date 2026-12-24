/**
 * One YouTube video at a time (docs/designs/sites, JavaScript): on a page with two or more YouTube embeds, starting one pauses the
 * others. Built in, so an author writes nothing. The renderer turns on each embed's messages (enablejsapi=1) and serves
 * SCRIPT from the site itself, so the CSP needs no YouTube script: these are the messages YouTube's own iframe_api script sends
 * and receives. Pure.
 */
import type { CheerioAPI, Cheerio } from "cheerio";
import type { AnyNode } from "domhandler";

/** Not a path a draft file can have, so it can't clash with the author's own. */
export const YOUTUBE_SCRIPT_PATH = "/roadie-youtube.js";

const HOSTS = new Set(["www.youtube.com", "youtube.com", "www.youtube-nocookie.com"]);

/** A YouTube embed's address with its messages on, or null when it isn't a YouTube embed. */
export function youtubeEmbed(src: string): string | null {
  let u: URL;
  try { u = new URL(src); } catch { return null; }
  if (u.protocol !== "https:" || !HOSTS.has(u.hostname) || !u.pathname.startsWith("/embed/")) return null;
  // youtube.com only redirects to www, which is where its messages come from.
  if (u.hostname === "youtube.com") u.hostname = "www.youtube.com";
  u.searchParams.set("enablejsapi", "1");
  return u.toString();
}

/** Turn the messages on for a page with two or more embeds. True when the page needs the script. */
export function prepareYoutube($: CheerioAPI, root: Cheerio<AnyNode>): boolean {
  const embeds = root.find("iframe[src]").toArray().flatMap((el) => { const src = youtubeEmbed($(el).attr("src")!); return src ? [{ el, src }] : []; });
  if (embeds.length < 2) return false;
  for (const e of embeds) $(e.el).attr("src", e.src);
  return true;
}

export const YOUTUBE_SCRIPT = `// Roadie: starting one YouTube video on this page pauses the others.
(function () {
  "use strict";
  var ORIGINS = ["https://www.youtube.com", "https://www.youtube-nocookie.com"];
  var PLAYING = 1, BUFFERING = 3;
  var players = [];

  function say(p, message) {
    message.id = p.id;
    message.channel = "widget";
    if (p.frame.contentWindow) p.frame.contentWindow.postMessage(JSON.stringify(message), p.origin);
  }

  // A player says nothing until it is greeted, and misses a greeting sent before it is ready: repeat until it answers.
  function greet(p) {
    clearTimeout(p.timer);
    var tries = 0;
    (function again() {
      if (p.heard || tries++ >= 40) return;
      say(p, { event: "listening" });
      p.timer = setTimeout(again, 250);
    })();
  }

  function changed(p, state) {
    var was = p.state;
    p.state = state;
    if (state !== PLAYING || was === PLAYING) return;
    players.forEach(function (other) {
      if (other !== p && (other.state === PLAYING || other.state === BUFFERING)) say(other, { event: "command", func: "pauseVideo", args: [] });
    });
  }

  window.addEventListener("message", function (e) {
    if (typeof e.data !== "string" || ORIGINS.indexOf(e.origin) < 0) return;
    var p = players.filter(function (x) { return x.frame.contentWindow === e.source; })[0];
    if (!p) return;
    var m;
    try { m = JSON.parse(e.data); } catch (_) { return; }
    if (!m || typeof m !== "object") return;
    if (!p.heard) {
      p.heard = true;
      say(p, { event: "command", func: "addEventListener", args: ["onStateChange"] });
    }
    if (m.event === "onStateChange" && typeof m.info === "number") changed(p, m.info);
    else if (m.info && typeof m.info.playerState === "number") changed(p, m.info.playerState);
  });

  Array.prototype.forEach.call(document.querySelectorAll("iframe[src]"), function (frame) {
    var origin = new URL(frame.src, location.href).origin;
    if (ORIGINS.indexOf(origin) < 0) return;
    var p = { id: "roadie-" + players.length, frame: frame, origin: origin, state: undefined, heard: false, timer: 0 };
    players.push(p);
    // A lazy embed loads when it is scrolled to; an embed that loads again is a new player.
    frame.addEventListener("load", function () { p.heard = false; p.state = undefined; greet(p); });
  });
  // One that loaded before this script ran has no load event left to wait for.
  function all() { players.forEach(function (p) { if (!p.heard) greet(p); }); }
  if (document.readyState === "complete") all(); else window.addEventListener("load", all);
})();
`;
