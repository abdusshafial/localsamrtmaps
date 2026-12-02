import { categories } from "./categories.js";

const paths = {
  brand: '<path d="M19 10C19 15 12 21 12 21S5 15 5 10a7 7 0 1 1 14 0Z"/><path d="M8.5 10.5h2l1.2-2.5 1.1 4 1.1-1.5h1.6"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  pulse: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  water: '<path d="M2 8c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 13c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 18c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/>',
  wifi: '<path d="M3 8a14 14 0 0 1 18 0M6 12a9.5 9.5 0 0 1 12 0m-9 4a4.5 4.5 0 0 1 6 0"/><circle cx="12" cy="19" r=".8"/>',
  toilet: '<path d="M4 3h6v8h11a7 7 0 0 1-5 7v3H9v-4a7 7 0 0 1-4-6H4V3Zm1 8h8"/>',
  plug: '<path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4"/>',
  medical: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3Z"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  road: '<path d="m6 4-3 16m15-16 3 16M12 4v3m0 3v4m0 3v3"/>'
};

const icon = (name) => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
const element = (tag, className, content) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
};
const $ = (id) => document.getElementById(id);
for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);

const home = [23.7604, 90.3909];
const districts = [
  ["ধানমন্ডি", "dhanmondi", 23.7466, 90.3748],
  ["মোহাম্মদপুর", "mohammadpur", 23.7571, 90.3658],
  ["কারওয়ান বাজার", "karwan bazar", 23.75, 90.3938],
  ["ফার্মগেট", "farmgate", 23.7572, 90.3884],
  ["গুলশান", "gulshan", 23.7936, 90.4149],
  ["মিরপুর", "mirpur", 23.8147, 90.3664],
  ["বনানী", "banani", 23.7939, 90.4042],
  ["রমনা", "ramna", 23.7375, 90.4001],
  ["উত্তরা", "uttara", 23.8759, 90.3795]
];
const samples = [
  ["power", "ধানমন্ডি ২৭", 23.7554, 90.3759, 0],
  ["flood", "মোহাম্মদপুর", 23.7665, 90.3638, 300],
  ["pharmacy", "ফার্মগেট", 23.7594, 90.3886, 0],
  ["network", "কারওয়ান বাজার", 23.7479, 90.3949, 0],
  ["ev", "তেজগাঁও", 23.7722, 90.4084, 0],
  ["toilet", "রমনা", 23.7368, 90.4048, 0]
].map(([category, place, latitude, longitude, radius]) => ({
  id: "sample-" + category, category, place, latitude, longitude, radius, note: "", sample: true
}));
const number = new Intl.NumberFormat("bn-BD", { maximumFractionDigits: 4, useGrouping: false });
const date = new Intl.DateTimeFormat("bn-BD", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
const coordinates = (lat, lng) => number.format(lat) + ", " + number.format(lng);
const placeLabel = (report) => report.place || coordinates(report.latitude, report.longitude);

let reports = null;
let communityHistory = false;
let connectionError = false;
let archive = false;
let filter = "all";
let selectedId;
let listSignature;
let requestSequence = 0;
let toastTimer;
let map;
let mapLayers;
let picking = false;
let position;
let reportType = "live";
let selectedCategory;
let pending;
let sending = false;
const markers = new Map();

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3800);
}

function updateConnection(error) {
  connectionError = error;
  $("sync-status").textContent = error ? "সংযোগ বিচ্ছিন্ন" : "লাইভ সংযোগ";
  $("status-dot").className = "status-dot " + (error ? "offline" : "online");
}

async function refresh() {
  const request = ++requestSequence;
  try {
    const response = await fetch("/api/reports" + (archive ? "?view=archive" : ""), { signal: AbortSignal.timeout(9000) });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== requestSequence) return;
    reports = data.reports;
    communityHistory = data.hasCommunityReports ?? (communityHistory || reports.length > 0);
    updateConnection(false);
  } catch {
    if (request !== requestSequence) return;
    updateConnection(true);
  }
  render();
}

function reportTime(report) {
  if (report.sample) return "নমুনা";
  if (report.expiresAt === null) return "স্থায়ী";
  if (archive) return "মেয়াদ শেষ";
  const minutes = Math.max(1, Math.ceil((report.expiresAt - Date.now()) / 60000));
  if (minutes < 60) return number.format(minutes) + " মিনিট বাকি";
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return number.format(hours) + " ঘণ্টা বাকি";
  return number.format(Math.ceil(hours / 24)) + " দিন বাকি";
}

function render() {
  const now = Date.now();
  const demo = reports?.length === 0 && !communityHistory && !archive && !connectionError;
  const source = demo ? samples : (reports ?? []);
  const query = $("search").value.trim().toLocaleLowerCase();
  const visible = source.filter((report) => {
    const category = categories[report.category];
    const validTime = report.sample || archive || report.expiresAt === null || report.expiresAt > now;
    const text = [category.label, report.place, report.note].join(" ").toLocaleLowerCase();
    return validTime && (filter === "all" || category.type === filter) && text.includes(query);
  });
  const signature = JSON.stringify([archive, filter, query, connectionError, reports === null, demo, visible]);
  if (signature === listSignature) {
    for (const node of $("reports").querySelectorAll("[data-clock]")) {
      const report = visible.find((entry) => entry.id === node.dataset.clock);
      const time = reportTime(report);
      if (node.textContent !== time) node.textContent = time;
    }
    return;
  }
  listSignature = signature;
  const context = $("feed-context");
  context.hidden = !demo;
  context.textContent = demo ? "ম্যাপের ব্যবহার দেখাতে নমুনা পিন দেখানো হচ্ছে।" : "";

  const list = $("reports");
  const activeId = document.activeElement?.dataset?.report;
  const contents = visible.map(makeCard);
  if (!contents.length) {
    let message = "এখনো কোনো রিপোর্ট নেই। ম্যাপে প্রথম রিপোর্টটি যোগ করুন।";
    if (archive) message = "এখনো কোনো মেয়াদোত্তীর্ণ রিপোর্ট নেই।";
    if (query) message = "এই খোঁজে কোনো রিপোর্ট মেলেনি। পরিচিত এলাকার নাম লিখে Enter চাপলে ম্যাপে যেতে পারবেন।";
    if (reports === null) message = connectionError ? "রিপোর্ট পাওয়া যায়নি। সংযোগ ফিরলে ফিড আবার লোড হবে।" : "রিপোর্ট লোড হচ্ছে…";
    contents.push(element("div", "empty", message));
  }
  list.replaceChildren(...contents);
  if (activeId) [...list.children].find((card) => card.dataset.report === activeId)?.focus({ preventScroll: true });
  renderMarkers(visible);
}

function makeCard(report) {
  const category = categories[report.category];
  const card = element("button", "report-card");
  card.type = "button";
  card.dataset.report = report.id;
  if (report.id === selectedId) card.setAttribute("aria-current", "true");
  const symbol = element("span", "category-icon color-" + category.color);
  symbol.innerHTML = icon(category.icon);
  const details = element("span");
  details.append(element("strong", "report-title", category.label), element("span", "report-place", placeLabel(report)));
  const meta = element("span", "report-meta");
  const time = element("span", "", reportTime(report));
  time.dataset.clock = report.id;
  meta.append(time);
  meta.insertAdjacentHTML("beforeend", icon(category.type === "live" ? "clock" : "pin"));
  card.append(symbol, details, meta);
  card.addEventListener("click", () => {
    if (!map) return toast("ম্যাপটি এখনও লোড হয়নি।");
    if (picking) return choosePosition(report.latitude, report.longitude);
    showReport(report);
  });
  return card;
}

function reportDetails(report) {
  const content = element("div");
  content.append(element("strong", "", categories[report.category].label), element("p", "", placeLabel(report)));
  if (report.note) content.append(element("p", "", report.note));
  if (report.radius) content.append(element("p", "", "এলাকার ব্যাসার্ধ " + number.format(report.radius) + " মিটার"));
  if (report.sample) content.append(element("p", "", "এটি একটি নমুনা পিন।"));
  else if (report.expiresAt) content.append(element("p", "", "মেয়াদ " + date.format(report.expiresAt)));
  const action = element("button", "button button-secondary", "এখানে রিপোর্ট দিন");
  action.type = "button";
  action.addEventListener("click", () => choosePosition(report.latitude, report.longitude));
  content.append(action);
  return content;
}

function showReport(report) {
  selectedId = report.id;
  for (const card of $("reports").querySelectorAll("button")) {
    if (card.dataset.report === selectedId) card.setAttribute("aria-current", "true");
    else card.removeAttribute("aria-current");
  }
  const marker = markers.get(report.id)?.marker;
  if (!marker) return;
  if (innerWidth <= 760) document.querySelector(".map-panel").scrollIntoView({ block: "nearest" });
  map.setView(marker.getLatLng(), Math.max(map.getZoom(), 13), { animate: false });
  marker.bindPopup(reportDetails(report), { minWidth: 175, maxWidth: 240 }).openPopup();
}

function renderMarkers(visible) {
  if (!mapLayers) return;
  const wanted = new Set(visible.map((report) => report.id));
  for (const [id, { marker, circle }] of markers) {
    if (wanted.has(id)) continue;
    mapLayers.removeLayer(marker);
    if (circle) mapLayers.removeLayer(circle);
    markers.delete(id);
  }
  for (const report of visible) {
    if (markers.has(report.id)) continue;
    const latlng = [report.latitude, report.longitude];
    const category = categories[report.category];
    const popupOrPick = () => picking ? choosePosition(...latlng) : showReport(report);
    const circle = report.radius ? L.circle(latlng, {
      radius: report.radius, color: category.color === "blue" ? "#387cbc" : "#ac6728",
      weight: 2, fillOpacity: .18, bubblingMouseEvents: false
    }).addTo(mapLayers).on("click", popupOrPick) : null;
    const marker = L.marker(latlng, {
      icon: L.divIcon({
        className: "map-pin-shell", iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -17],
        html: '<span class="map-pin ' + category.type + ' color-' + category.color + '">' + icon(category.icon) + '</span>'
      }),
      title: category.label + " · " + placeLabel(report)
    }).addTo(mapLayers).on("click", popupOrPick);
    marker.getElement()?.setAttribute("aria-label", category.label + " · " + placeLabel(report));
    markers.set(report.id, { marker, circle });
  }
}

function setupMap() {
  if (!globalThis.L) {
    $("map-failure").hidden = false;
    $("start-report").disabled = true;
    return;
  }
  map = L.map("map", { zoomControl: false, scrollWheelZoom: true, minZoom: 3, maxZoom: 19 }).setView(home, 13);
  map.attributionControl.setPrefix(false);
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  let failures = 0;
  tiles.on("loading", () => { failures = 0; });
  tiles.on("tileerror", () => { failures++; });
  tiles.on("load", () => { $("map-failure").hidden = failures === 0; });
  $("retry-map").addEventListener("click", () => tiles.redraw());
  mapLayers = L.layerGroup().addTo(map);
  map.on("click", ({ latlng }) => {
    if (picking) choosePosition(latlng.lat, latlng.lng);
  });
  $("map").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && picking) setPicking(false, true);
  });
  $("home").addEventListener("click", () => map.setView(home, 13));
  $("zoom-in").addEventListener("click", () => map.zoomIn());
  $("zoom-out").addEventListener("click", () => map.zoomOut());
  $("locate").addEventListener("click", () => {
    if (!navigator.geolocation) return toast("এই ব্রাউজারে অবস্থান পাওয়া যাচ্ছে না।");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => map.setView([coords.latitude, coords.longitude], 16),
      () => toast("অবস্থান পাওয়া যায়নি। ব্রাউজারের লোকেশন অনুমতি দেখুন।"),
      { timeout: 7000, maximumAge: 30000 }
    );
  });
  if (reports !== null) {
    listSignature = undefined;
    render();
  }
}

function setPicking(value, restoreFocus = false) {
  picking = value;
  $("pick-panel").hidden = !value;
  $("map").classList.toggle("picking", value);
  $("start-report").setAttribute("aria-pressed", String(value));
  if (value) {
    map.closePopup();
    document.querySelector(".map-panel").scrollIntoView({ block: "nearest" });
    $("pick-center").focus({ preventScroll: true });
  } else if (restoreFocus) {
    $("start-report").focus({ preventScroll: true });
  }
}

function choosePosition(latitude, longitude) {
  position = {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number((((longitude + 180) % 360 + 360) % 360 - 180).toFixed(6))
  };
  if (Math.abs(position.latitude) > 85) return toast("ম্যাপে আরেকটি জায়গা বেছে নিন।");
  setPicking(false);
  map.closePopup();
  $("coordinates").textContent = coordinates(position.latitude, position.longitude);
  $("report-form").reset();
  $("report-error").hidden = true;
  pending = undefined;
  setReportType("live");
  $("report-dialog").showModal();
}

function setReportType(type) {
  reportType = type;
  selectedCategory = undefined;
  for (const button of document.querySelectorAll("[data-type]")) {
    button.setAttribute("aria-pressed", String(button.dataset.type === type));
  }
  $("live-fields").hidden = type !== "live";
  const options = Object.entries(categories).filter(([, category]) => category.type === type).map(([key, category]) => {
    const button = element("button");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = icon(category.icon);
    button.append(category.label);
    button.addEventListener("click", () => {
      selectedCategory = key;
      for (const option of $("category-select").children) option.setAttribute("aria-pressed", String(option === button));
      $("report-error").hidden = true;
    });
    return button;
  });
  $("category-select").replaceChildren(...options);
}

function reportId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const parts = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0"));
  return [parts.slice(0, 4), parts.slice(4, 6), parts.slice(6, 8), parts.slice(8, 10), parts.slice(10)].map((part) => part.join("")).join("-");
}

async function submitReport(event) {
  event.preventDefault();
  if (sending) return;
  const message = $("report-error");
  if (!selectedCategory) {
    message.textContent = "একটি ক্যাটাগরি বেছে নিন।";
    message.hidden = false;
    $("category-select").firstElementChild?.focus();
    return;
  }
  const live = reportType === "live";
  const details = {
    category: selectedCategory, ...position,
    radius: live ? Number($("radius").value) : 0,
    duration: live ? Number($("duration").value) : null,
    place: $("place").value.trim(), note: $("note").value.trim()
  };
  const signature = JSON.stringify(details);
  if (signature !== pending?.signature) pending = { signature, id: reportId() };
  const inputs = [...event.currentTarget.querySelectorAll("button, input, select, textarea")];
  sending = true;
  inputs.forEach((input) => { input.disabled = true; });
  $("submit-label").textContent = "জমা হচ্ছে…";
  message.hidden = true;
  try {
    const response = await fetch("/api/reports", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: pending.id, ...details }),
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    ++requestSequence;
    reports = [data.report, ...(archive ? [] : (reports ?? []).filter((report) => report.id !== data.report.id))];
    selectedId = data.report.id;
    communityHistory = true;
    setArchive(false);
    setFilter("all");
    $("search").value = "";
    updateConnection(false);
    render();
    $("report-dialog").close();
    showReport(data.report);
    toast("রিপোর্টটি ম্যাপে যোগ হয়েছে।");
    void refresh();
  } catch (failure) {
    message.textContent = failure instanceof Error && failure.message.includes("রিপোর্ট")
      ? failure.message : "রিপোর্ট জমা দেওয়া যায়নি। আবার চেষ্টা করুন।";
    message.hidden = false;
  } finally {
    sending = false;
    inputs.forEach((input) => { input.disabled = false; });
    $("submit-label").textContent = "রিপোর্ট জমা দিন";
    if (!$("report-dialog").open) $("start-report").focus({ preventScroll: true });
  }
}

function setFilter(value) {
  filter = value;
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.setAttribute("aria-pressed", String(button.dataset.filter === value));
  }
}

function setArchive(value) {
  archive = value;
  $("archive").setAttribute("aria-pressed", String(value));
  $("archive").querySelector("span:last-child").textContent = value ? "সক্রিয় রিপোর্ট" : "আর্কাইভ";
  $("list-title").textContent = value ? "মেয়াদোত্তীর্ণ রিপোর্ট" : "সাম্প্রতিক রিপোর্ট";
}

$("archive").addEventListener("click", () => {
  setArchive(!archive);
  setFilter("all");
  reports = null;
  render();
  void refresh();
});
for (const button of document.querySelectorAll("[data-filter]")) {
  button.addEventListener("click", () => {
    if (archive) {
      setArchive(false);
      reports = null;
      void refresh();
    }
    setFilter(button.dataset.filter);
    render();
  });
}
$("search").addEventListener("input", render);
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const query = $("search").value.trim().toLocaleLowerCase();
  if (!query || !map) return;
  const district = districts.find(([name, alias]) => name.startsWith(query) || alias.startsWith(query));
  if (district) {
    map.setView(district.slice(2), 15);
    document.querySelector(".map-panel").scrollIntoView({ block: "nearest" });
  } else {
    $("reports").querySelector("button")?.click();
  }
});
$("start-report").addEventListener("click", () => setPicking(!picking));
$("cancel-pick").addEventListener("click", () => setPicking(false, true));
$("pick-center").addEventListener("click", () => {
  const { lat, lng } = map.getCenter();
  choosePosition(lat, lng);
});
for (const button of document.querySelectorAll("[data-type]")) {
  button.addEventListener("click", () => setReportType(button.dataset.type));
}
$("report-form").addEventListener("submit", submitReport);
$("close-report").addEventListener("click", () => $("report-dialog").close());
$("report-dialog").addEventListener("cancel", (event) => { if (sending) event.preventDefault(); });
$("report-dialog").addEventListener("close", () => { if (!sending) $("start-report").focus({ preventScroll: true }); });
if (!globalThis.L) $("retry-map").addEventListener("click", () => location.reload(), { once: true });

setupMap();
void refresh();
setInterval(() => { if (!document.hidden) void refresh(); }, 8000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(); });
