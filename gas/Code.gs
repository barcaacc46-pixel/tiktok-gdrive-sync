const SECRET_KEY = "tiktok-sync-secret";

function getOrCreateFolder(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.secret !== SECRET_KEY) {
      return jsonOut({ ok: false, error: "Unauthorized" });
    }

    const rootName = body.drive_folder || "TikTokSync";
    const rootFolder = getOrCreateFolder(DriveApp.getRootFolder(), rootName);

    if (body.action === "get_history") {
      const files = rootFolder.getFilesByName("history.json");
      if (!files.hasNext()) return jsonOut({ ok: true, history: {} });
      const content = files.next().getBlob().getDataAsString();
      return jsonOut({ ok: true, history: JSON.parse(content || "{}") });
    }

    if (body.action === "save_history") {
      const files = rootFolder.getFilesByName("history.json");
      const jsonStr = JSON.stringify(body.history || {}, null, 2);
      if (files.hasNext()) {
        files.next().setContent(jsonStr);
      } else {
        rootFolder.createFile("history.json", jsonStr, MimeType.PLAIN_TEXT);
      }
      return jsonOut({ ok: true });
    }

    if (body.action === "upload") {
      let targetFolder = getOrCreateFolder(rootFolder, body.username);
      if (body.subfolder) {
        targetFolder = getOrCreateFolder(targetFolder, body.subfolder);
      }
      if (targetFolder.getFilesByName(body.filename).hasNext()) {
        return jsonOut({ ok: true, skipped: true });
      }
      const bytes = Utilities.base64Decode(body.data);
      const blob = Utilities.newBlob(bytes, body.mime_type || "application/octet-stream", body.filename);
      targetFolder.createFile(blob);
      return jsonOut({ ok: true });
    }

    if (body.action === "list_accounts") {
      const folders = rootFolder.getFolders();
      const accounts = [];
      while (folders.hasNext()) {
        const f = folders.next();
        const name = f.getName();
        if (name === "test") continue;
        accounts.push({ name: name, id: f.getId() });
      }
      return jsonOut({ ok: true, accounts: accounts });
    }

    if (body.action === "list_media") {
      const username = (body.username || "").replace(/^@/, "");
      const it = rootFolder.getFoldersByName(username);
      if (!it.hasNext()) {
        return jsonOut({ ok: true, items: [], totals: { video: 0, photo: 0, story: 0 } });
      }
      const userFolder = it.next();
      const items = [];
      let videoCount = 0;
      let photoCount = 0;
      let storyCount = 0;

      // Direct video/image/story files in user folder
      const files = userFolder.getFiles();
      while (files.hasNext()) {
        const file = files.next();
        const fname = file.getName();
        const lower = fname.toLowerCase();
        if (lower.endsWith(".mp3") || lower.endsWith(".m4a")) continue;

        const isStory = lower.includes("story");
        const isImg = lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp");
        const type = isStory ? "story" : (isImg ? "photo" : "video");
        if (type === "story") storyCount++;
        else if (type === "photo") photoCount++;
        else videoCount++;

        const fid = file.getId();
        const postId = fname.replace(/\.[^.]+$/, "");
        items.push({
          id: postId,
          type: type,
          name: fname,
          size: file.getSize(),
          createdAt: file.getDateCreated().getTime(),
          fileId: fid,
          thumbUrl: "https://drive.google.com/thumbnail?id=" + fid + "&sz=w400",
          previewUrl: "https://drive.google.com/file/d/" + fid + "/preview",
          downloadUrl: "https://drive.google.com/uc?export=download&id=" + fid,
          slides: null
        });
      }

      // Photo slide subfolders
      const subfolders = userFolder.getFolders();
      while (subfolders.hasNext()) {
        const sf = subfolders.next();
        const sfName = sf.getName();
        const isStoryFolder = sfName.toLowerCase().includes("story");
        const sfFiles = sf.getFiles();
        const slides = [];
        let latestCreated = sf.getDateCreated().getTime();

        while (sfFiles.hasNext()) {
          const sfile = sfFiles.next();
          const sname = sfile.getName().toLowerCase();
          if (sname.endsWith(".mp3") || sname.endsWith(".m4a")) continue;
          const sid = sfile.getId();
          const cTime = sfile.getDateCreated().getTime();
          if (cTime > latestCreated) latestCreated = cTime;
          slides.push({
            name: sfile.getName(),
            fileId: sid,
            thumbUrl: "https://drive.google.com/thumbnail?id=" + sid + "&sz=w400",
            previewUrl: "https://drive.google.com/file/d/" + sid + "/preview",
            downloadUrl: "https://drive.google.com/uc?export=download&id=" + sid
          });
        }

        if (slides.length > 0) {
          slides.sort((a, b) => a.name.localeCompare(b.name));
          const type = isStoryFolder ? "story" : "photo";
          if (type === "story") storyCount++;
          else photoCount++;

          items.push({
            id: sfName,
            type: type,
            name: sfName + " (" + slides.length + " foto)",
            size: 0,
            createdAt: latestCreated,
            fileId: slides[0].fileId,
            thumbUrl: slides[0].thumbUrl,
            previewUrl: slides[0].previewUrl,
            downloadUrl: slides[0].downloadUrl,
            slides: slides
          });
        }
      }

      return jsonOut({
        ok: true,
        items: items,
        totals: { video: videoCount, photo: photoCount, story: storyCount }
      });
    }

    return jsonOut({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonOut({ ok: false, error: err.toString() });
  }
}
