const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "library.json");
const UPLOAD_DIR = path.join(ROOT, "uploads");
const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = Math.ceil((MAX_FILE_BYTES + 2 * 1024 * 1024) * 4 / 3) + 128_000;

const defaultCatalogs = [
  { id: "books", name: "Books", category: "books", description: "Reading and documents." },
  { id: "music", name: "Music", category: "music", description: "Tracks and albums." },
  { id: "videos", name: "Videos", category: "videos", description: "Videos to watch." }
];

const allowedFormats = {
  books: {
    pdf: ["application/pdf"],
    epub: ["application/epub+zip", "application/epub", "application/octet-stream"],
    mobi: ["application/x-mobipocket-ebook", "application/octet-stream"],
    docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"],
    txt: ["text/plain"]
  },
  music: {
    mp3: ["audio/mpeg", "audio/mp3"],
    flac: ["audio/flac", "audio/x-flac"],
    wav: ["audio/wav", "audio/x-wav", "audio/wave"],
    aac: ["audio/aac", "audio/x-aac"],
    ogg: ["audio/ogg", "application/ogg"]
  },
  videos: {
    mp4: ["video/mp4"],
    mkv: ["video/x-matroska", "application/octet-stream"],
    avi: ["video/x-msvideo", "video/avi", "application/octet-stream"],
    mov: ["video/quicktime"],
    webm: ["video/webm"]
  }
};

const responseTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};
const writeLimits = new Map();
let writeQueue = Promise.resolve();

function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(value));
}

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, maxLength);
}

function isRateLimited(req) {
  const key = req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const current = writeLimits.get(key);
  if (!current || now - current.startedAt >= 60_000) {
    writeLimits.set(key, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > 15;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on("data", chunk => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        tooLarge = true;
        reject(Object.assign(new Error("Request is too large."), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) return;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw Object.assign(new Error("Request body must be a JSON object."), { status: 400 });
        }
        resolve(body);
      } catch (error) {
        reject(error.status ? error : Object.assign(new Error("Request body must be valid JSON."), { status: 400 }));
      }
    });

    req.on("error", reject);
  });
}

async function readLibrary() {
  try {
    const contents = await fs.readFile(DATA_FILE, "utf8");
    if (!contents.trim()) {
      const initial = { catalogs: defaultCatalogs, media: [], requests: [] };
      await fs.writeFile(DATA_FILE, `${JSON.stringify(initial, null, 2)}\n`, "utf8");
      return initial;
    }
    const library = JSON.parse(contents);
    if (!Array.isArray(library.catalogs) || !Array.isArray(library.media)) {
      throw new Error("Library data must contain catalogs and media arrays.");
    }
    if (!Array.isArray(library.requests)) library.requests = [];
    return library;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await fs.mkdir(DATA_DIR, { recursive: true });
    const initial = { catalogs: defaultCatalogs, media: [], requests: [] };
    await fs.writeFile(DATA_FILE, `${JSON.stringify(initial, null, 2)}\n`, "utf8");
    return initial;
  }
}

function getGuestId(req, res) {
  const cookies = req.headers.cookie || "";
  const guestMatch = cookies.match(/(?:^|;\s*)gather_guest=([a-f0-9]{64})(?:;|$)/i);
  if (guestMatch) return guestMatch[1];

  const guestId = crypto.randomBytes(32).toString("hex");
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `gather_guest=${guestId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
  return guestId;
}

function updateLibrary(update) {
  const operation = writeQueue.then(async () => {
    const library = await readLibrary();
    const result = await update(library);
    const temporaryFile = `${DATA_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporaryFile, `${JSON.stringify(library, null, 2)}\n`, "utf8");
    await fs.rename(temporaryFile, DATA_FILE);
    return result;
  });
  writeQueue = operation.catch(() => { });
  return operation;
}

function validateUpload(body) {
  const title = cleanText(body.title, 100);
  const creator = cleanText(body.creator, 80);
  const category = cleanText(body.category, 20);
  const collectionId = cleanText(body.collectionId, 100);
  const originalName = cleanText(body.filename, 180);
  const mimeType = cleanText(body.mimeType, 100).toLowerCase();
  const encoded = typeof body.fileBase64 === "string" ? body.fileBase64 : "";
  const coverEncoded = typeof body.coverBase64 === "string" ? body.coverBase64 : "";

  if (!title || !creator || !["books", "music", "videos"].includes(category)) {
    throw Object.assign(new Error("Title, creator, and a valid category are required."), { status: 400 });
  }
  if (!originalName || originalName.includes("/") || originalName.includes("\\") || originalName.startsWith(".")) {
    throw Object.assign(new Error("Choose a valid file name."), { status: 400 });
  }

  const extension = path.extname(originalName).slice(1).toLowerCase();
  const supportedMimes = Object.hasOwn(allowedFormats[category], extension)
    ? allowedFormats[category][extension]
    : null;
  if (!supportedMimes || !supportedMimes.includes(mimeType)) {
    throw Object.assign(new Error("This file format is not supported for the selected category."), { status: 415 });
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw Object.assign(new Error("Uploaded file data is invalid."), { status: 400 });
  }

  const file = Buffer.from(encoded, "base64");
  if (!file.length || file.length > MAX_FILE_BYTES || file.toString("base64") !== encoded) {
    throw Object.assign(new Error("Files must be between 1 byte and 10 MB."), { status: 413 });
  }

  let cover = null;
  if (coverEncoded) {
    const coverMimeType = cleanText(body.coverMimeType, 50).toLowerCase();
    const coverExtensions = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const coverExtension = Object.hasOwn(coverExtensions, coverMimeType) ? coverExtensions[coverMimeType] : null;
    if (!coverExtension || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(coverEncoded)) {
      throw Object.assign(new Error("Cover photos must be JPG, PNG, or WEBP images."), { status: 415 });
    }
    const coverFile = Buffer.from(coverEncoded, "base64");
    const signatureIsValid = coverMimeType === "image/jpeg"
      ? coverFile.length > 3 && coverFile[0] === 0xff && coverFile[1] === 0xd8 && coverFile[2] === 0xff
      : coverMimeType === "image/png"
        ? coverFile.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : coverFile.length > 12 && coverFile.toString("ascii", 0, 4) === "RIFF" && coverFile.toString("ascii", 8, 12) === "WEBP";
    if (!signatureIsValid || coverFile.length > 2 * 1024 * 1024) {
      throw Object.assign(new Error("Cover photo must be a valid image no larger than 2 MB."), { status: 413 });
    }
    cover = { mimeType: coverMimeType, extension: coverExtension, file: coverFile };
  }

  return { title, creator, category, collectionId, originalName, extension, mimeType, file, cover };
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/session") {
    getGuestId(req, res);
    sendJson(res, 200, { ready: true });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/requests") {
    const guestId = getGuestId(req, res);
    const library = await readLibrary();
    const requests = library.requests.filter(item => item.requesterId === guestId);
    sendJson(res, 200, { requests });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/library") {
    const library = await readLibrary();
    const query = cleanText(url.searchParams.get("q") || "", 100).toLowerCase();
    const category = cleanText(url.searchParams.get("category") || "", 20);
    const media = library.media.filter(item => {
      const matchesCategory = !category || item.category === category;
      const matchesQuery = !query ||
        `${item.title} ${item.creator} ${item.filename}`.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
    const stats = {
      books: library.media.filter(item => item.category === "books").length,
      music: library.media.filter(item => item.category === "music").length,
      videos: library.media.filter(item => item.category === "videos").length,
      totalBytes: library.media.reduce((total, item) => total + item.size + (item.coverSize || 0), 0)
    };
    sendJson(res, 200, { catalogs: library.catalogs, media, stats });
    return true;
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/")) {
    if (isRateLimited(req)) {
      sendJson(res, 429, { error: "Too many changes. Try again in a minute." });
      return true;
    }

    if (url.pathname === "/api/requests") {
      const body = await readJson(req);
      const title = cleanText(body.title, 120);
      const category = cleanText(body.category, 20);
      const details = cleanText(body.details, 1000);
      if (!title || !details || !["books", "music", "videos", "other"].includes(category)) {
        sendJson(res, 400, { error: "A title, category, and request details are required." });
        return true;
      }
      const requestItem = await updateLibrary(library => {
        const created = {
          id: crypto.randomUUID(),
          title,
          category,
          details,
          requesterEmail: session.email,
          status: "Pending",
          createdAt: new Date().toISOString()
        };
        library.requests.unshift(created);
        return created;
      });
      sendJson(res, 201, { request: requestItem });
      return true;
    }

    if (url.pathname === "/api/catalogs") {
      const body = await readJson(req);
      const name = cleanText(body.name, 50);
      const category = cleanText(body.category, 20);
      if (!name || !["books", "music", "videos"].includes(category)) {
        sendJson(res, 400, { error: "Collection name and a valid category are required." });
        return true;
      }

      const catalog = await updateLibrary(library => {
        const duplicate = library.catalogs.some(item =>
          item.category === category && item.name.toLowerCase() === name.toLowerCase()
        );
        if (duplicate) {
          throw Object.assign(new Error("A collection with that name already exists in this category."), { status: 409 });
        }
        const created = {
          id: crypto.randomUUID(),
          name,
          category,
          description: cleanText(body.description, 200)
        };
        library.catalogs.push(created);
        return created;
      });
      sendJson(res, 201, { catalog });
      return true;
    }

    if (url.pathname === "/api/media") {
      const body = await readJson(req);
      const upload = validateUpload(body);
      const mediaId = crypto.randomUUID();
      const storedName = `${mediaId}.${upload.extension}`;
      const item = await updateLibrary(async library => {
        const collection = library.catalogs.find(catalog =>
          catalog.id === upload.collectionId && catalog.category === upload.category
        );
        if (!collection) {
          throw Object.assign(new Error("Choose a collection belonging to the selected category."), { status: 400 });
        }

        await fs.mkdir(UPLOAD_DIR, { recursive: true });
        await fs.writeFile(path.join(UPLOAD_DIR, storedName), upload.file, { flag: "wx" });
        let coverUrl = null;
        if (upload.cover) {
          const coverName = `${mediaId}.${upload.cover.extension}`;
          await fs.writeFile(path.join(UPLOAD_DIR, coverName), upload.cover.file, { flag: "wx" });
          coverUrl = `/covers/${coverName}`;
        }
        const saved = {
          id: mediaId,
          title: upload.title,
          creator: upload.creator,
          category: upload.category,
          collectionId: collection.id,
          collectionName: collection.name,
          filename: upload.originalName,
          mimeType: upload.mimeType,
          size: upload.file.length,
          coverUrl,
          coverSize: upload.cover ? upload.cover.file.length : 0,
          addedAt: new Date().toISOString(),
          url: `/files/${storedName}`
        };
        library.media.unshift(saved);
        return saved;
      });
      sendJson(res, 201, { media: item });
      return true;
    }

    sendJson(res, 404, { error: "API endpoint not found." });
    return true;
  }

  if (url.pathname.startsWith("/api/")) {
    sendJson(res, 404, { error: "API endpoint not found." });
    return true;
  }
  return false;
}

async function serveFile(req, res, url) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendJson(res, 400, { error: "Invalid URL." });
    return;
  }

  if (pathname.startsWith("/files/")) {
    const storedName = pathname.slice("/files/".length);
    if (!/^[0-9a-f-]{36}\.[a-z0-9]{1,8}$/i.test(storedName)) {
      sendJson(res, 404, { error: "File not found." });
      return;
    }
    const library = await readLibrary();
    const item = library.media.find(media => media.url === `/files/${storedName}`);
    if (!item) {
      sendJson(res, 404, { error: "File not found." });
      return;
    }
    const file = await fs.readFile(path.join(UPLOAD_DIR, storedName));
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${storedName}"`,
      "Content-Length": file.length,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(file);
    return;
  }

  if (pathname.startsWith("/covers/")) {
    const storedName = pathname.slice("/covers/".length);
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(storedName)) {
      sendJson(res, 404, { error: "Cover image not found." });
      return;
    }
    const library = await readLibrary();
    const item = library.media.find(media => media.coverUrl === `/covers/${storedName}`);
    if (!item) {
      sendJson(res, 404, { error: "Cover image not found." });
      return;
    }
    const image = await fs.readFile(path.join(UPLOAD_DIR, storedName));
    const extension = path.extname(storedName).toLowerCase();
    const mimeType = extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg";
    res.writeHead(200, {
      "Content-Type": mimeType,
      "Content-Length": image.length,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(image);
    return;
  }

  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!["index.html", "library.js", "#style.css"].includes(relativePath)) {
    sendJson(res, 404, { error: "Page not found." });
    return;
  }
  try {
    const file = await fs.readFile(path.join(ROOT, relativePath));
    res.writeHead(200, {
      "Content-Type": responseTypes[path.extname(relativePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(file);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendJson(res, 404, { error: "Page not found." });
      return;
    }
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (await handleApi(req, res, url)) return;
    if ((url.pathname.startsWith("/files/") || url.pathname.startsWith("/covers/")) && !getSession(req)) {
      sendJson(res, 401, { error: "Verify your email to access library files." });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }
    await serveFile(req, res, url);
  } catch (error) {
    if (res.headersSent || res.destroyed) return;
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    sendJson(res, status, {
      error: status >= 500 ? "The server could not complete that request." : error.message
    });
  }
});

server.listen(PORT, () => {
  console.log(`Multimedia Library is running at http://localhost:${PORT}`);
});