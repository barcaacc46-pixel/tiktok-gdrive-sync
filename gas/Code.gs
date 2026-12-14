const SECRET_KEY = "tiktok-sync-secret"; // Boleh diganti atau biarkan sama

function getOrCreateFolder(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.secret !== SECRET_KEY) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const rootName = body.drive_folder || "TikTokSync";
    const rootFolder = getOrCreateFolder(DriveApp.getRootFolder(), rootName);

    if (body.action === "get_history") {
      const files = rootFolder.getFilesByName("history.json");
      if (!files.hasNext()) {
        return ContentService.createTextOutput(JSON.stringify({ ok: true, history: {} }))
          .setMimeType(ContentService.MimeType.JSON);
      }
      const content = files.next().getBlob().getDataAsString();
      return ContentService.createTextOutput(JSON.stringify({ ok: true, history: JSON.parse(content || "{}") }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === "save_history") {
      const files = rootFolder.getFilesByName("history.json");
      const jsonStr = JSON.stringify(body.history || {}, null, 2);
      if (files.hasNext()) {
        files.next().setContent(jsonStr);
      } else {
        rootFolder.createFile("history.json", jsonStr, MimeType.PLAIN_TEXT);
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === "upload") {
      let targetFolder = getOrCreateFolder(rootFolder, body.username);
      if (body.subfolder) {
        targetFolder = getOrCreateFolder(targetFolder, body.subfolder);
      }
      const existing = targetFolder.getFilesByName(body.filename);
      if (existing.hasNext()) {
        return ContentService.createTextOutput(JSON.stringify({ ok: true, skipped: true }))
          .setMimeType(ContentService.MimeType.JSON);
      }
      const bytes = Utilities.base64Decode(body.data);
      const blob = Utilities.newBlob(bytes, body.mime_type || "application/octet-stream", body.filename);
      targetFolder.createFile(blob);
      return ContentService.createTextOutput(JSON.stringify({ ok: true }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unknown action" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
