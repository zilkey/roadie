/**
 * The drop box site.photos.drop shows inside Claude (an MCP App, docs/designs/sites/mcp-site-editing.md): a static page the
 * host renders in a sandboxed frame. It shrinks each photo in the browser and sends it back through the host as a tools/call
 * to site.photos.upload, so it needs no network, no CSP exception and no token of ours. It holds no band's data. Only
 * messages from the window that embeds it are read, and all text it shows is set with textContent.
 */
export const PHOTO_BOX_MIME = "text/html;profile=mcp-app";

export const PHOTO_BOX_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Add website photos</title>
<style>
:root{color-scheme:light dark}
body{margin:0;padding:12px;font:15px/1.4 system-ui,sans-serif;color:#1c1c1c;background:#fff}
@media (prefers-color-scheme: dark){body{color:#eee;background:#222}}
#drop{border:2px dashed #999;border-radius:12px;padding:24px 16px;text-align:center}
#drop.over{border-color:#c98a00;background:rgba(201,138,0,.12)}
button{font:inherit;font-weight:600;padding:10px 18px;border-radius:8px;border:1px solid #888;background:transparent;color:inherit;cursor:pointer;margin-top:10px}
ul{list-style:none;padding:0;margin:12px 0 0}li{padding:3px 0;overflow-wrap:anywhere}
</style></head><body>
<div id="drop"><div>Drag photos here</div><button type="button" id="pick">Choose photos</button><input type="file" id="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden></div>
<ul id="list" aria-live="polite"></ul>
<button type="button" id="tell" hidden>Tell Claude they're added</button>
<script>
(function(){
  var next = 1, waiting = {}, added = [], busy = Promise.resolve();
  var drop = document.getElementById("drop"), input = document.getElementById("file"), list = document.getElementById("list"), tell = document.getElementById("tell");
  function send(msg){ window.parent.postMessage(msg, "*"); }
  function request(method, params){
    return new Promise(function(resolve, reject){
      var id = next++; waiting[id] = { resolve: resolve, reject: reject };
      send({ jsonrpc: "2.0", id: id, method: method, params: params });
      setTimeout(function(){ if (waiting[id]) { delete waiting[id]; reject(new Error("No answer from the chat")); } }, 60000);
    });
  }
  function notify(method, params){ send({ jsonrpc: "2.0", method: method, params: params || {} }); }
  function resize(){ notify("ui/notifications/size-changed", { height: Math.ceil(document.documentElement.getBoundingClientRect().height) }); }
  window.addEventListener("message", function(e){
    if (e.source !== window.parent) return;
    var m = e.data; if (!m || m.jsonrpc !== "2.0") return;
    if (m.method && m.id !== undefined) { send({ jsonrpc: "2.0", id: m.id, result: {} }); return; }
    var w = waiting[m.id]; if (!w) return;
    delete waiting[m.id];
    if (m.error) w.reject(new Error(m.error.message || "Failed")); else w.resolve(m.result);
  });
  request("ui/initialize", { appInfo: { name: "roadie-photos", version: "1.0.0" }, appCapabilities: {}, protocolVersion: "2026-01-26" })
    .then(function(){ notify("ui/notifications/initialized"); resize(); }, function(){});

  // A phone photo is far over a tool call's size: draw it smaller first. The server re-encodes it again and drops its location.
  function shrink(file){
    return new Promise(function(resolve, reject){
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function(){
        var keep = file.type === "image/png" || file.type === "image/webp", sides = [2000, 1600, 1200, 900, 600], i = 0, out;
        do {
          var s = Math.min(1, sides[i] / Math.max(img.naturalWidth, img.naturalHeight));
          var c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          out = keep && i === 0 ? c.toDataURL("image/png") : c.toDataURL(keep ? "image/webp" : "image/jpeg", 0.85);
          i++;
        } while (out.length > 900000 && i < sides.length);
        URL.revokeObjectURL(url);
        resolve(out.slice(out.indexOf(",") + 1));
      };
      img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error("This browser can't open that file. Use a JPEG or PNG.")); };
      img.src = url;
    });
  }
  function add(files){
    Array.prototype.forEach.call(files, function(file){
      var li = document.createElement("li"); li.textContent = file.name + ": adding…"; list.appendChild(li); resize();
      busy = busy.then(function(){
        return shrink(file).then(function(data){ return request("tools/call", { name: "site.photos.upload", arguments: { name: file.name || "photo.jpg", data: data } }); })
          .then(function(r){
            var text = r && r.content && r.content[0] && r.content[0].text, body = {};
            try { body = JSON.parse(text); } catch (e) {}
            if (!r || r.isError || !body.result || !body.result.path) throw new Error((body.error && body.error.message) || "Not added");
            added.push(body.result.path);
            li.textContent = file.name + ": added as " + body.result.path;
            tell.hidden = false;
          })
          .catch(function(e){ li.textContent = file.name + ": " + e.message; })
          .then(resize);
      });
    });
  }
  document.getElementById("pick").addEventListener("click", function(){ input.click(); });
  input.addEventListener("change", function(){ add(input.files); input.value = ""; });
  ["dragenter", "dragover"].forEach(function(t){ document.addEventListener(t, function(e){ e.preventDefault(); drop.className = "over"; }); });
  ["dragleave", "drop"].forEach(function(t){ document.addEventListener(t, function(e){ e.preventDefault(); drop.className = ""; }); });
  document.addEventListener("drop", function(e){ if (e.dataTransfer) add(e.dataTransfer.files); });
  tell.addEventListener("click", function(){
    tell.disabled = true;
    request("ui/message", { role: "user", content: [{ type: "text", text: "I added these photos to the website: " + added.join(", ") }] })
      .then(function(){ tell.textContent = "Sent"; }, function(){ tell.textContent = "Type in the chat: I added the photos"; });
  });
})();
</script></body></html>
`;
