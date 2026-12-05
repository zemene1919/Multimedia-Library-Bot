let items = [];
let collections = [
  { id: "books", name: "Books", category: "books" },
  { id: "music", name: "Music", category: "music" },
  { id: "videos", name: "Videos", category: "videos" }
];
const favorites = new Set(JSON.parse(localStorage.getItem("gather-favorites") || "[]"));
let activeView = "all";
let activeCollection = null;
let searchTerm = "";
let toastTimer;
let currentEmail = "";
let libraryStats = { books: 0, music: 0, videos: 0, totalBytes: 0 };

const categoryNames = { books: "Books", music: "Music", videos: "Videos" };
const grid = document.querySelector("#media-grid");

async function apiRequest(url, options) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The server request failed.");
  return result;
}

async function loadLibrary() {
  try {
    const result = await apiRequest("/api/library");
    items = result.media;
    collections = result.catalogs;
    libraryStats = result.stats;
    updateUploadCollections();
    render();
  } catch (error) {
    notify(error.message);
  }
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function renderStats() {
  document.querySelector("#books-count").textContent = libraryStats.books;
  document.querySelector("#music-count").textContent = libraryStats.music;
  document.querySelector("#videos-count").textContent = libraryStats.videos;
  document.querySelector("#storage-total").textContent = formatBytes(libraryStats.totalBytes);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[character]));
}

function render() {
  renderStats();
  const requestsView = activeView === "requests";
  document.querySelector("#library-view").hidden = requestsView;
  document.querySelector("#requests-view").hidden = !requestsView;

  let shown = items.filter(item =>
    activeView === "all" || activeView === "favorites" ||
    item.category === activeView
  );
  if (activeView === "favorites") shown = shown.filter(item => favorites.has(item.id));
  if (activeCollection) shown = shown.filter(item => item.collectionId === activeCollection);
  if (searchTerm) {
    shown = shown.filter(item =>
      `${item.title} ${item.creator} ${item.filename}`.toLowerCase().includes(searchTerm)
    );
  }

  document.querySelector("#result-count").textContent =
    `${shown.length} ${shown.length === 1 ? "item" : "items"}`;
  document.querySelector("#empty").hidden = shown.length > 0;
  grid.hidden = shown.length === 0;
  grid.innerHTML = shown.map(item => {
    const saved = favorites.has(item.id);
    const symbol = item.category === "books" ? "▤" : item.category === "music" ? "♫" : "▷";
    return `<article class="card">
      <div class="cover ${item.category}">
        ${item.coverUrl ? `<img src="${escapeHtml(item.coverUrl)}" alt="Cover for ${escapeHtml(item.title)}">` : ""}
        <span class="cover-mark">${symbol}</span>
        <button class="heart${saved ? " saved" : ""}" data-favorite="${item.id}" aria-label="Toggle favorite">${saved ? "♥" : "♡"}</button>
      </div>
      <div class="card-info">
        <div class="card-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
        <div class="card-creator">${escapeHtml(item.creator)}</div>
        <div class="card-footer"><span>${escapeHtml(item.filename)}</span><a href="${item.url}" download="${escapeHtml(item.filename)}">Download ↓</a></div>
      </div>
    </article>`;
  }).join("");

  document.querySelector("#collections").innerHTML = collections.map(collection => {
    const icon = collection.category === "books" ? "▤" :
      collection.category === "music" ? "♫" : "▷";
    const count = items.filter(item => item.collectionId === collection.id).length;
    return `<button class="collection" data-collection="${collection.id}">
      <span class="collection-icon">${icon}</span>
      <span><strong>${escapeHtml(collection.name)}</strong>
      <small>${count} items · ${categoryNames[collection.category]}</small></span>
    </button>`;
  }).join("");

  const label = activeView === "all" ? "Discover" :
    activeView === "favorites" ? "Favorites" :
      activeView === "requests" ? "Requests" : categoryNames[activeView];
  document.querySelector("#view-label").textContent = `/ ${label}`;
  document.querySelector("#media-heading").textContent =
    activeCollection
      ? collections.find(collection => collection.id === activeCollection)?.name || label
      : activeView === "all" ? "Recently added" : `${label} in your library`;
  document.querySelectorAll(".nav-button").forEach(button =>
    button.classList.toggle("active", button.dataset.view === activeView)
  );
}

function notify(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
}

document.querySelectorAll(".nav-button").forEach(button => {
  button.addEventListener("click", () => {
    activeView = button.dataset.view;
    activeCollection = null;
    render();
    if (activeView === "requests") loadRequests();
  });
});

document.querySelectorAll("[data-stat-view]").forEach(button => {
  button.addEventListener("click", () => {
    activeView = button.dataset.statView;
    activeCollection = null;
    render();
    document.querySelector("#media-heading").scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

document.querySelector("#storage-stat").addEventListener("click", () => {
  const count = items.length;
  const coverCount = items.filter(item => item.coverUrl).length;
  const perCategory = Object.entries(categoryNames)
    .map(([key, name]) => `${name}: ${libraryStats[key]}`)
    .join(" · ");
  document.querySelector("#storage-details").textContent =
    `${formatBytes(libraryStats.totalBytes)} currently used by ${count} media files and ${coverCount} cover photos.`;
  document.querySelector("#storage-breakdown").textContent = `Items by category: ${perCategory}`;
  document.querySelector("#storage-dialog").showModal();
});

document.querySelector("#collections").addEventListener("click", event => {
  const button = event.target.closest("[data-collection]");
  if (!button) return;
  activeCollection = button.dataset.collection;
  activeView = collections.find(collection => collection.id === activeCollection).category;
  render();
});

document.querySelector("#search").addEventListener("input", event => {
  searchTerm = event.target.value.trim().toLowerCase();
  render();
});

grid.addEventListener("click", event => {
  const button = event.target.closest("[data-favorite]");
  if (!button) return;
  const id = button.dataset.favorite;
  if (favorites.has(id)) favorites.delete(id);
  else favorites.add(id);
  localStorage.setItem("gather-favorites", JSON.stringify([...favorites]));
  render();
});

function updateUploadCollections() {
  const category = document.querySelector("#upload-form [name=category]").value;
  const choices = collections.filter(collection => collection.category === category);
  document.querySelector("#upload-collection").innerHTML = choices.map(collection =>
    `<option value="${collection.id}">${escapeHtml(collection.name)}</option>`
  ).join("");
}

async function loadRequests() {
  try {
    const result = await apiRequest("/api/requests");
    const requests = result.requests;
    document.querySelector("#request-count").textContent =
      `${requests.length} ${requests.length === 1 ? "request" : "requests"}`;
    document.querySelector("#request-list").innerHTML = requests.length
      ? requests.map(request => `<article class="request-card">
          <div class="request-heading">
            <div><strong>${escapeHtml(request.title)}</strong><small> · ${escapeHtml(categoryNames[request.category] || "Other")}</small></div>
            <span class="request-status">${escapeHtml(request.status)}</span>
          </div>
          <p>${escapeHtml(request.details)}</p>
          <small>${new Date(request.createdAt).toLocaleString()}</small>
        </article>`).join("")
      : '<div class="empty"><h3>No requests yet.</h3>Your suggestions will appear here.</div>';
  } catch (error) {
    notify(error.message);
  }
}

function openUpload() {
  updateUploadCollections();
  document.querySelector("#upload-dialog").showModal();
}

document.querySelector("#open-upload").addEventListener("click", openUpload);
document.querySelector("#upload-form [name=category]").addEventListener("change", updateUploadCollections);
document.querySelector("#new-collection").addEventListener("click", () =>
  document.querySelector("#collection-dialog").showModal()
);
document.querySelectorAll("[data-close]").forEach(button =>
  button.addEventListener("click", () =>
    document.querySelector(`#${button.dataset.close}`).close()
  )
);

let authEmail = "";
const authDialog = document.querySelector("#auth-dialog");

function showAuthDialog() {
  if (!authDialog.open) authDialog.showModal();
}

authDialog.addEventListener("cancel", event => event.preventDefault());

document.querySelector("#email-form").addEventListener("submit", async event => {
  event.preventDefault();
  const submitButton = event.currentTarget.querySelector("[type=submit]");
  const status = document.querySelector("#email-status");
  authEmail = new FormData(event.currentTarget).get("email").trim().toLowerCase();
  status.textContent = "";
  submitButton.disabled = true;
  try {
    const result = await apiRequest("/api/auth/send-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: authEmail })
    });
    document.querySelector("#email-form").hidden = true;
    document.querySelector("#code-form").hidden = false;
    document.querySelector("#code-status").textContent = result.message;
    document.querySelector('#code-form [name="code"]').focus();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#change-email").addEventListener("click", () => {
  document.querySelector("#code-form").hidden = true;
  document.querySelector("#email-form").hidden = false;
  document.querySelector("#code-status").textContent = "";
});

document.querySelector("#code-form").addEventListener("submit", async event => {
  event.preventDefault();
  const submitButton = event.currentTarget.querySelector("[type=submit]");
  const status = document.querySelector("#code-status");
  const code = new FormData(event.currentTarget).get("code").trim();
  status.textContent = "";
  submitButton.disabled = true;
  try {
    await apiRequest("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: authEmail, code })
    });
    currentEmail = authEmail;
    authDialog.close();
    await loadLibrary();
    notify(`Signed in as ${currentEmail}.`);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#request-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const submitButton = event.currentTarget.querySelector("[type=submit]");
  submitButton.disabled = true;
  try {
    await apiRequest("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: form.get("title"),
        category: form.get("category"),
        details: form.get("details")
      })
    });
    event.currentTarget.reset();
    await loadRequests();
    notify("Your request was sent.");
  } catch (error) {
    notify(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#cover-input").addEventListener("change", event => {
  const image = event.currentTarget.files[0];
  const preview = document.querySelector("#cover-preview");
  if (!image) {
    preview.removeAttribute("src");
    preview.style.display = "none";
    return;
  }
  if (image.size > 2 * 1024 * 1024) {
    event.currentTarget.value = "";
    notify("Cover photos must be 2 MB or smaller.");
    return;
  }
  preview.src = URL.createObjectURL(image);
  preview.style.display = "block";
});

document.querySelector("#upload-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const file = form.get("file");
  if (!file || !file.size) return;
  if (file.size > 10 * 1024 * 1024) {
    notify("Files must be 10 MB or smaller.");
    return;
  }

  const submitButton = event.currentTarget.querySelector("[type=submit]");
  submitButton.disabled = true;
  try {
    const readFile = selectedFile => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read the selected file."));
      reader.readAsDataURL(selectedFile);
    });
    const fileDataUrl = await readFile(file);
    const cover = form.get("cover");
    const coverDataUrl = cover && cover.size ? await readFile(cover) : "";
    const extension = file.name.split(".").pop().toLowerCase();
    const fallbackTypes = {
      pdf: "application/pdf", epub: "application/epub+zip",
      mobi: "application/x-mobipocket-ebook",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      txt: "text/plain", mp3: "audio/mpeg", flac: "audio/flac", wav: "audio/wav",
      aac: "audio/aac", ogg: "audio/ogg", mp4: "video/mp4",
      mkv: "video/x-matroska", avi: "video/x-msvideo",
      mov: "video/quicktime", webm: "video/webm"
    };
    await apiRequest("/api/media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: form.get("title"),
        creator: form.get("creator"),
        category: form.get("category"),
        collectionId: form.get("collection"),
        filename: file.name,
        mimeType: file.type || fallbackTypes[extension] || "",
        fileBase64: String(fileDataUrl).split(",")[1],
        coverMimeType: cover && cover.size ? cover.type : "",
        coverBase64: coverDataUrl ? String(coverDataUrl).split(",")[1] : ""
      })
    });
    event.currentTarget.reset();
    document.querySelector("#upload-dialog").close();
    updateUploadCollections();
    activeView = "all";
    activeCollection = null;
    await loadLibrary();
    notify("Added to your library.");
  } catch (error) {
    notify(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#collection-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = form.get("name").trim();
  const category = form.get("category");
  const submitButton = event.currentTarget.querySelector("[type=submit]");
  submitButton.disabled = true;
  try {
    await apiRequest("/api/catalogs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, category })
    });
    document.querySelector("#collection-dialog").close();
    event.currentTarget.reset();
    await loadLibrary();
    notify(`Collection "${name}" created.`);
  } catch (error) {
    notify(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

updateUploadCollections();
render();
apiRequest("/api/session").then(session => {
  if (session.authenticated) {
    currentEmail = session.email;
    loadLibrary();
  } else {
    showAuthDialog();
  }
}).catch(error => {
  showAuthDialog();
  notify(error.message);
});
