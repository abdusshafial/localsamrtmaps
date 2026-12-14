import { categories, durations, radii } from "./categories.js";
import { mergeSavedPoints, normalizePoint, normalizeSavedPointName, parsePoint, parsePointPair, parseSavedBackup, readSavedPoints, savedPointID, savedPointKey, savedPointNameLimit, savePoint } from "./locations.js";

const paths = {
  brand: '<path d="M19 10C19 15 12 21 12 21S5 15 5 10a7 7 0 1 1 14 0Z"/><path d="M8.5 10.5h2l1.2-2.5 1.1 4 1.1-1.5h1.6"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  pulse: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  toilet: '<path d="M4 3h6v8h11a7 7 0 0 1-5 7v3H9v-4a7 7 0 0 1-4-6H4V3Zm1 8h8"/>',
  medical: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6V3Z"/>',
  water: '<path d="M2 8c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 13c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2M2 18c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/>',
  wifi: '<path d="M3 8a14 14 0 0 1 18 0M6 12a9.5 9.5 0 0 1 12 0m-9 4a4.5 4.5 0 0 1 6 0"/><circle cx="12" cy="19" r=".8"/>',
  plug: '<path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  road: '<path d="m6 4-3 16m15-16 3 16M12 4v3m0 3v4m0 3v3"/>'
};
const icon = (name) => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
const element = (tag, content) => {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
};
const $ = (id) => document.getElementById(id);
for (const node of document.querySelectorAll("[data-icon]")) node.innerHTML = icon(node.dataset.icon);

const home = [25.55009, 89.06561];
const homeZoom = 15;
const weatherMaxAge = 60 * 60 * 1000;
const digits = new Intl.NumberFormat("bn-BD", { maximumFractionDigits: 5, useGrouping: false });
const date = new Intl.DateTimeFormat("bn-BD", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
const distance = (meters) => digits.format(meters) + " মিটার";
let map;
let resultLayers;
let placeLayers;
let selection;
let selectionAccuracy;
let activeRequest;
let toastTimer;
let copyRequest = 0;
let liveTimer;
let liveRequest;
let liveData;

function notify(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4500);
}

function mapPoint(latitude, longitude) {
  const worlds = Math.round((map.getCenter().lng - longitude) / 360);
  return [latitude, longitude + 360 * worlds];
}

function makeMarker(point, name, tone, title, layer) {
  const marker = L.marker(point, {
    icon: L.divIcon({
      className: "map-pin-shell", iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -17],
      html: '<span class="map-pin node color-' + tone + '">' + icon(name) + '</span>'
    }),
    title
  }).addTo(layer);
  marker.getElement()?.setAttribute("aria-label", title);
  return marker;
}

function showPlaces(id, places, symbol, tone, label, radius, mapAvailable) {
  const container = $(id);
  if (!places.length) {
    const message = mapAvailable ? digits.format(radius / 1000) + " কিমির মধ্যে তালিকাভুক্ত " + label + " পাওয়া যায়নি।" : "ম্যাপের তথ্যসূত্রে এখন সংযোগ হচ্ছে না।";
    container.replaceChildren(element("p", message));
    return;
  }
  const list = element("ul", "");
  for (const place of places) {
    const title = place.name || (place.obstacle === "bridge" ? "সেতু" : place.obstacle === "road" ? "রাস্তা" : label);
    const entry = element("li", "");
    const button = element("button", title);
    button.type = "button";
    const facts = [distance(place.distance)];
    if (place.access === "customers") facts.push("গ্রাহকদের জন্য");
    if (place.open24) facts.push("২৪ ঘণ্টা খোলা হিসেবে তালিকাভুক্ত");
    else if (id === "pharmacy-result") facts.push("২৪ ঘণ্টা খোলা কি না যাচাই হয়নি");
    if (place.obstacle) facts.push("ম্যাপে চলাচলের অনুপযোগী");
    if (place.source === "report") facts.push("স্থানীয় রিপোর্ট");
    if (place.note) facts.push(place.note);
    const detail = facts.join(" · ");
    entry.append(button, element("small", detail));
    list.append(entry);
    const marker = makeMarker(mapPoint(place.lat, place.lon), symbol, tone, title, placeLayers);
    const popup = element("div", "");
    popup.append(element("strong", title), element("p", detail));
    const link = element("a", "OpenStreetMap-এ দেখুন");
    const lat = place.lat.toFixed(5);
    const lon = place.lon.toFixed(5);
    link.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
    link.className = "popup-link";
    popup.append(link);
    marker.bindPopup(popup);
    button.addEventListener("click", () => {
      map.panTo(marker.getLatLng());
      marker.openPopup();
      if (matchMedia("(max-width: 760px)").matches) {
        $("map-panel").scrollIntoView({ block: "start" });
      }
    });
  }
  container.replaceChildren(list);
}

function showDirectory(entries) {
  const result = $("pharmacy-result");
  for (const entry of entries) {
    const block = element("p", "");
    block.className = "directory-entry";
    const source = element("a", entry.name);
    source.href = entry.url;
    block.append(source, " · " + entry.address, element("small", "স্থানীয় ডিরেক্টরির ঠিকানা। সঠিক পিন ও বর্তমানে চালু কি না, যাচাই হয়নি।"));
    result.append(block);
  }
}

const spotTypes = {
  pharmacy: ["pharmacy", "medical", "green", "ফার্মেসি"],
  toilets: ["toilet", "toilet", "teal", "টয়লেট"],
  ev: ["ev", "plug", "green", "ইভি চার্জিং পয়েন্ট"],
  atm: ["atm", "card", "teal", "এটিএম"],
  damage: ["damage", "road", "rose", "ক্ষতিগ্রস্ত রাস্তা বা সেতু"]
};
const alertLabels = {
  power: ["কাছাকাছি বিদ্যুৎ বিভ্রাটের সক্রিয় রিপোর্ট আছে।", "এখন বিদ্যুৎ আছে কি না যাচাই করার মতো স্থানীয় লাইভ তথ্য নেই।"],
  flood: ["কাছাকাছি জলাবদ্ধতার সক্রিয় রিপোর্ট আছে।", "নির্বাচিত রাস্তায় পানি জমেছে কি না যাচাই করার মতো স্থানীয় রিপোর্ট নেই।"],
  network: ["কাছাকাছি নেটওয়ার্ক বিভ্রাটের সক্রিয় রিপোর্ট আছে।", "স্থানীয় ব্রডব্যান্ড বা মোবাইল নেটওয়ার্কের বর্তমান অবস্থা যাচাই হয়নি।"]
};
const resultIds = [...Object.values(spotTypes).map(([id]) => id), ...Object.keys(alertLabels), "road", "rain"];

function renderLive() {
  const now = Date.now();
  for (const [key, [active, unknown]] of Object.entries(alertLabels)) {
    const report = liveData?.alerts?.[key];
    $(key + "-result").textContent = report && report.expiresAt > now
      ? active + (report.place ? " · " + report.place : "") + (report.note ? " " + report.note : "") + " · প্রকাশ " + date.format(report.at) +
        " · মেয়াদ " + date.format(report.expiresAt)
      : liveData?.reportsAvailable === false ? "স্থানীয় রিপোর্ট সেবায় এখন সংযোগ হচ্ছে না।" : unknown;
  }
  const weather = liveData?.weather;
  $("rain-result").textContent = weather && now - weather.time < weatherMaxAge
    ? "আবহাওয়া মডেল · " + date.format(weather.time) + " পর্যন্ত " + digits.format(weather.interval / 60) +
      " মিনিটে " + digits.format(weather.mm) + " মিমি বৃষ্টিপাতের অনুমান।"
    : "বর্তমান বৃষ্টিপাতের অনুমান পাওয়া যায়নি।";
}

function scheduleLive() {
  clearTimeout(liveTimer);
  if (!selection || document.hidden) return;
  const expiresAt = Object.values(liveData?.alerts ?? {}).filter(Boolean).map((report) => report.expiresAt);
  if (liveData?.weather) expiresAt.push(liveData.weather.time + weatherMaxAge);
  const now = Date.now();
  const remaining = expiresAt.map((time) => time - now).filter((ms) => ms > 0);
  liveTimer = setTimeout(() => {
    if (liveRequest) {
      renderLive();
      scheduleLive();
    } else {
      void refreshLive();
    }
  }, Math.min(30000, ...remaining) + 25);
}

async function refreshLive() {
  const point = selection;
  if (!point || document.hidden || activeRequest || liveRequest) return;
  const controller = new AbortController();
  liveRequest = controller;
  renderLive();
  scheduleLive();
  try {
    const params = new URLSearchParams({ lat: point[0].toFixed(5), lon: point[1].toFixed(5) });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
    const response = await fetch("/api/location/live?" + params, { signal });
    if (response.ok) {
      const result = await response.json();
      if (point === selection && !controller.signal.aborted) liveData = result;
    }
  } catch {
    // Any expired report is still hidden by the client clock.
  } finally {
    if (liveRequest === controller) liveRequest = undefined;
  }
  if (point !== selection || controller.signal.aborted) return;
  renderLive();
  scheduleLive();
}

function showDetails({ map: details, live, nodes, directory, searchRadius, roadRadius }) {
  liveData = live;
  if (Number.isFinite(searchRadius) && searchRadius > 0) {
    L.circle(mapPoint(...selection), {
      radius: searchRadius, color: "#236a92", weight: 1, dashArray: "5 6",
      fill: false, interactive: false
    }).addTo(resultLayers).bringToBack();
  }
  renderLive();
  let placeCount = 0;
  for (const [key, [id, symbol, tone, label]] of Object.entries(spotTypes)) {
    const nearby = [...(details?.[key] ?? []), ...(nodes[key] ?? [])]
      .sort((a, b) => a.distance - b.distance).slice(0, 5);
    placeCount += nearby.length;
    showPlaces(id + "-result", nearby, symbol, tone, label, searchRadius, Boolean(details) && details.source !== "partial");
  }
  showDirectory(directory);
  $("places-title").textContent = "সুবিধা ও অবকাঠামো · " + digits.format(placeCount) + "টি পিন";
  const road = details?.road;
  const roadLabel = road?.type === "paved" ? "পাকা রাস্তা" : road?.type === "unpaved" ? "কাঁচা রাস্তা" : "রাস্তার ধরন ম্যাপে উল্লেখ নেই";
  const surfaceNames = { asphalt: "অ্যাসফল্ট", concrete: "কংক্রিট", gravel: "খোয়া", dirt: "মাটি", sand: "বালু" };
  const surface = Object.hasOwn(surfaceNames, road?.surface) ? surfaceNames[road.surface] : null;
  const incomplete = !details || details.source === "partial";
  $("road-result").textContent = road
    ? [road.name, roadLabel, surface, distance(road.distance) + " দূরে"].filter(Boolean).join(" · ")
    : !incomplete ? distance(roadRadius) + " এর মধ্যে ম্যাপে কোনো পথ বা রাস্তা পাওয়া যায়নি।" : "রাস্তার তথ্যসূত্রে এখন সংযোগ হচ্ছে না।";
  const snapshot = details?.source === "snapshot";
  $("lookup-status").textContent = snapshot ? "সংরক্ষিত ম্যাপের তথ্য" : incomplete ? "ম্যাপের ফল অসম্পূর্ণ" : "লোকেশনের তথ্য";
  $("retry-lookup").hidden = !incomplete && !snapshot;
  if (snapshot) {
    $("map-source-date").textContent = " · সংরক্ষিত ম্যাপ " +
      new Intl.DateTimeFormat("bn-BD", { dateStyle: "long", timeZone: "UTC" }).format(new Date(details.snapshotDate));
  }
}

async function inspect(rawLatitude, rawLongitude, retry = false, accuracy) {
  if (!Number.isFinite(rawLatitude) || !Number.isFinite(rawLongitude) || Math.abs(rawLatitude) > 85) return notify("৮৫ ডিগ্রি অক্ষাংশের ভেতরে লোকেশন বেছে নিন।");
  const point = normalizePoint(rawLatitude, rawLongitude);
  const [latitude, lon] = point;
  const changed = selection?.[0] !== latitude || selection[1] !== lon;
  if (changed) {
    selection = point;
    selectionAccuracy = undefined;
  }
  if (Number.isFinite(accuracy) && accuracy > 0) selectionAccuracy = accuracy;
  $("save-point").disabled = false;
  $("save-point-name").disabled = false;
  if (changed) $("save-point-name").value = "";
  if (changed) {
    $("report-panel").open = false;
    $("report-status").textContent = "";
  }
  $("report-panel").hidden = false;
  clearTimeout(liveTimer);
  liveRequest?.abort();
  liveRequest = undefined;
  liveData = undefined;
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  resultLayers.clearLayers();
  placeLayers.clearLayers();
  map.closePopup();
  makeMarker(mapPoint(...selection), "pin", "blue", "নির্বাচিত জায়গা", resultLayers);
  if (selectionAccuracy) {
    L.circle(mapPoint(...selection), {
      radius: selectionAccuracy, color: "#176445", weight: 1, fillOpacity: 0.12, interactive: false
    }).addTo(resultLayers).bringToBack();
  }
  const coordinates = digits.format(latitude) + ", " + digits.format(lon);
  $("coordinates").textContent = coordinates;
  $("coordinates-form").elements.latitude.value = latitude.toFixed(5);
  $("coordinates-form").elements.longitude.value = lon.toFixed(5);
  $("coordinates-status").textContent = "";
  $("report-point").textContent = coordinates;
  $("location-share").hidden = false;
  $("share-fallback").hidden = true;
  $("lookup-status").textContent = "তথ্য খোঁজা হচ্ছে…";
  $("map-source-date").textContent = "";
  $("places-title").textContent = "সুবিধা ও অবকাঠামো";
  $("results").hidden = false;
  $("results").setAttribute("aria-busy", "true");
  $("welcome").hidden = true;
  $("retry-lookup").hidden = true;
  for (const id of resultIds) $(id + "-result").textContent = "তথ্য খোঁজা হচ্ছে…";
  try {
    const params = new URLSearchParams({ lat: latitude.toFixed(5), lon: lon.toFixed(5) });
    if (retry) params.set("retry", "1");
    const response = await fetch("/api/location?" + params, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)])
    });
    if (!response.ok) throw new Error("Lookup failed");
    const result = await response.json();
    if (!controller.signal.aborted) showDetails(result);
  } catch {
    if (controller.signal.aborted) return;
    for (const id of resultIds) $(id + "-result").textContent = "তথ্য পাওয়া যায়নি।";
    $("lookup-status").textContent = "লোকেশনের তথ্য আনা যায়নি";
    $("retry-lookup").hidden = false;
  } finally {
    if (activeRequest === controller) {
      activeRequest = undefined;
      $("results").setAttribute("aria-busy", "false");
      scheduleLive();
    }
  }
}

function addReportOption(select, value, label) {
  const option = element("option", label);
  option.value = value;
  select.append(option);
}

function setupReportForm() {
  const form = $("report-form");
  const categoryField = $("report-category");
  const status = $("report-status");
  let lastSubmission;
  for (const [value, category] of Object.entries(categories)) {
    addReportOption(categoryField, value, category.label);
  }
  for (const hours of durations) addReportOption($("report-duration"), hours, digits.format(hours) + " ঘণ্টা");
  for (const radius of radii) addReportOption($("report-radius"), radius, distance(radius || 100));
  $("report-duration").value = "6";

  function syncReportFields() {
    $("report-live-fields").hidden = categories[categoryField.value].type !== "live";
  }
  categoryField.addEventListener("change", syncReportFields);
  syncReportFields();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selection || $("report-fields").disabled) return;
    if (!globalThis.crypto?.randomUUID) {
      status.textContent = "রিপোর্ট পাঠাতে HTTPS বা localhost ব্যবহার করুন।";
      return;
    }
    const [latitude, longitude] = selection;
    const fields = new FormData(form);
    const category = categoryField.value;
    const live = categories[category].type === "live";
    const report = {
      category,
      latitude, longitude,
      radius: live ? Number(fields.get("radius")) : 0,
      place: fields.get("place").trim(), note: fields.get("note").trim(),
      duration: live ? Number(fields.get("duration")) : null
    };
    const payload = JSON.stringify(report);
    if (lastSubmission?.payload !== payload) {
      lastSubmission = { payload, id: crypto.randomUUID() };
    }
    const selectedHere = () => selection?.[0] === latitude && selection[1] === longitude;
    $("report-fields").disabled = true;
    status.textContent = "রিপোর্ট পাঠানো হচ্ছে…";
    let message = "রিপোর্ট পাঠানো যায়নি। আবার চেষ্টা করুন।";
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...report, id: lastSubmission.id }),
        signal: AbortSignal.timeout(10000)
      });
      const result = await response.json();
      if (!response.ok) {
        if (typeof result.error === "string") message = result.error;
        if (response.status === 409) lastSubmission = undefined;
        throw new Error("Report rejected");
      }
      lastSubmission = undefined;
      form.reset();
      $("report-duration").value = "6";
      syncReportFields();
      status.textContent = "";
      notify("রিপোর্ট প্রকাশ হয়েছে।");
      if (selectedHere()) void inspect(latitude, longitude);
    } catch {
      if (selectedHere()) status.textContent = message;
      else notify(message);
    } finally {
      $("report-fields").disabled = false;
    }
  });
}

function locationLink(point) {
  const url = new URL(location.href);
  const [latitude, longitude] = normalizePoint(...point);
  url.search = new URLSearchParams({ lat: latitude.toFixed(5), lon: longitude.toFixed(5) });
  url.hash = "";
  return url;
}

async function copyLocationValue(valueForPoint, label, confirmation) {
  const point = selection;
  if (!point) return;
  const request = ++copyRequest;
  const value = valueForPoint(point);
  $("share-fallback").hidden = true;
  try {
    await navigator.clipboard.writeText(value);
    if (request === copyRequest && point === selection) notify(confirmation);
  } catch {
    if (request !== copyRequest || point !== selection) return;
    const input = $("share-value");
    $("share-fallback-label").textContent = label;
    input.value = value;
    $("share-fallback").hidden = false;
    input.focus();
    input.select();
  }
}

function setupSavedPoints() {
  let storage;
  try { storage = globalThis.localStorage; } catch { /* Storage may be blocked. */ }
  let points = readSavedPoints(storage);
  $("save-point-name").maxLength = savedPointNameLimit;
  const list = $("saved-list");
  const status = $("saved-status");
  function persist(updated, message) {
    try {
      storage.setItem(savedPointKey, JSON.stringify(updated));
      points = updated;
      status.textContent = message;
      render();
      return true;
    } catch {
      status.textContent = "এই ব্রাউজারে সংরক্ষিত তালিকা বদলানো যায়নি।";
      return false;
    }
  }

  function render() {
    list.replaceChildren();
    $("saved-empty").hidden = points.length > 0;
    $("export-points").disabled = points.length === 0;
    for (const entry of points) {
      const { point, name } = entry;
      const id = savedPointID(point);
      const item = element("li", "");
      const coordinates = point.map((coordinate) => digits.format(coordinate)).join(", ");
      const open = element("button", name || coordinates);
      if (name) open.append(element("small", coordinates));
      open.type = "button";
      open.className = "button button-secondary";
      open.addEventListener("click", () => {
        map.setView(point, homeZoom);
        void inspect(...point);
      });
      const remove = element("button", "সরান");
      remove.type = "button";
      remove.className = "button button-secondary";
      remove.setAttribute("aria-label", (name || coordinates) + " তালিকা থেকে সরান");
      remove.addEventListener("click", () => {
        const current = readSavedPoints(storage);
        const index = current.findIndex((saved) => savedPointID(saved.point) === id);
        const updated = current.filter((saved) => savedPointID(saved.point) !== id);
        if (persist(updated, "জায়গাটি সরানো হয়েছে।")) {
          const next = list.children[Math.min(Math.max(0, index), updated.length - 1)];
          (next?.querySelector("button") ?? $("saved-panel").querySelector("summary")).focus();
        }
      });
      const edit = element("details", "");
      edit.className = "saved-edit";
      const summary = element("summary", "নাম বদলান");
      const form = element("form", "");
      const label = element("label", "জায়গার নাম");
      const input = element("input", "");
      input.maxLength = savedPointNameLimit;
      input.value = name;
      label.append(input);
      const submit = element("button", "নাম সংরক্ষণ করুন");
      submit.type = "submit";
      submit.className = "button button-secondary";
      form.append(label, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const current = readSavedPoints(storage);
        const index = current.findIndex((saved) => savedPointID(saved.point) === id);
        if (index === -1) {
          points = current;
          render();
          $("saved-panel").querySelector("summary").focus();
          status.textContent = "জায়গাটি আর সংরক্ষিত তালিকায় নেই।";
          return;
        }
        const updated = current.slice();
        updated[index] = { ...current[index], name: normalizeSavedPointName(input.value) };
        if (persist(updated, "নাম সংরক্ষণ হয়েছে।")) list.children[index]?.querySelector("summary").focus();
      });
      const link = element("a", "লোকেশনের লিংক");
      link.className = "saved-link";
      link.href = locationLink(point).href;
      edit.append(summary, form);
      item.append(open, remove, link, edit);
      list.append(item);
    }
  }

  $("save-point-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!selection) return;
    const nameField = $("save-point-name");
    const updated = savePoint(readSavedPoints(storage), selection, nameField.value);
    if (!updated) {
      status.textContent = "তালিকা পূর্ণ। নতুন জায়গা যোগ করতে আগে একটি জায়গা সরান।";
      return;
    }
    if (persist(updated, "জায়গাটি সংরক্ষণ হয়েছে।")) nameField.value = "";
  });
  $("export-points").addEventListener("click", () => {
    const backup = new Blob([JSON.stringify(points, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(backup);
    const link = element("a", "");
    link.href = url;
    link.download = "localpulse-saved-places.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("import-points").addEventListener("change", async ({ currentTarget }) => {
    const file = currentTarget.files[0];
    if (!file) return;
    currentTarget.disabled = true;
    try {
      if (file.size > 64 * 1024) {
        status.textContent = "ব্যাকআপ ফাইলটি ৬৪ কিলোবাইটের বেশি।";
        return;
      }
      const imported = parseSavedBackup(await file.text());
      const current = readSavedPoints(storage);
      const updated = mergeSavedPoints(current, imported);
      const added = updated.length - current.length;
      const skipped = imported.length - added;
      const message = imported.length
        ? digits.format(added) + "টি জায়গা যোগ হয়েছে।" +
          (skipped ? " " + digits.format(skipped) + "টি জায়গা আগে থেকেই আছে, ফাইলে একাধিকবার আছে, অথবা তালিকায় জায়গা খালি নেই।" : "")
        : "ব্যাকআপ ফাইলে কোনো জায়গা নেই।";
      if (added) persist(updated, message);
      else {
        points = current;
        render();
        status.textContent = message;
      }
    } catch {
      status.textContent = "ব্যাকআপ ফাইলটি পড়া যায়নি।";
    } finally {
      currentTarget.value = "";
      currentTarget.disabled = false;
    }
  });
  addEventListener("storage", (event) => {
    if (event.storageArea !== storage || (event.key !== savedPointKey && event.key !== null)) return;
    points = readSavedPoints(storage);
    render();
  });
  render();
  $("saved-panel").hidden = false;
}

function linkedPoint() {
  const params = new URLSearchParams(location.search);
  return parsePoint(params.get("lat"), params.get("lon"));
}

function setupMap() {
  if (!globalThis.L) {
    $("map-failure").hidden = false;
    for (const id of ["pick-center", "home", "locate", "zoom-in", "zoom-out"]) {
      $(id).disabled = true;
    }
    $("retry-map").addEventListener("click", () => location.reload(), { once: true });
    return;
  }
  const sharedPoint = linkedPoint();
  map = L.map("map", { zoomControl: false, minZoom: 3, maxZoom: 19, worldCopyJump: true }).setView(sharedPoint ?? home, homeZoom);
  map.attributionControl.setPrefix(false);
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  let tileLoaded = false;
  tiles.on("loading", () => { tileLoaded = false; });
  tiles.on("tileload", () => { tileLoaded = true; $("map-failure").hidden = true; });
  tiles.on("load", () => { $("map-failure").hidden = tileLoaded; });
  $("retry-map").addEventListener("click", () => { tileLoaded = false; tiles.redraw(); });
  tiles.addTo(map);
  resultLayers = L.layerGroup().addTo(map);
  placeLayers = L.layerGroup().addTo(map);
  map.on("click", ({ latlng }) => { void inspect(latlng.lat, latlng.lng); });
  $("pick-center").addEventListener("click", () => {
    const { lat, lng } = map.getCenter();
    void inspect(lat, lng);
  });
  $("retry-lookup").addEventListener("click", () => { if (selection) void inspect(...selection, true); });
  $("copy-coordinates").addEventListener("click", () => {
    void copyLocationValue((point) => point.map((value) => value.toFixed(5)).join(", "),
      "অক্ষাংশ ও দ্রাঘিমাংশ কপি করুন", "স্থানাঙ্ক কপি হয়েছে।");
  });
  $("share-location").addEventListener("click", () => {
    void copyLocationValue((point) => locationLink(point).href, "লোকেশনের লিংক কপি করুন", "লোকেশনের লিংক কপি হয়েছে।");
  });
  $("home").addEventListener("click", () => {
    map.setView(home, homeZoom);
    void inspect(...home);
  });
  $("zoom-in").addEventListener("click", () => map.zoomIn());
  $("zoom-out").addEventListener("click", () => map.zoomOut());
  $("locate").addEventListener("click", () => {
    if (!navigator.geolocation) return notify("এই ব্রাউজারে অবস্থান পাওয়া যাচ্ছে না।");
    const control = $("locate");
    const previousSelection = selection;
    control.disabled = true;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        control.disabled = false;
        if (selection !== previousSelection) return;
        if (Number.isFinite(coords.longitude) && Math.abs(coords.latitude) <= 85) {
          map.setView([coords.latitude, coords.longitude], 16);
        }
        void inspect(coords.latitude, coords.longitude, false, coords.accuracy);
      },
      () => {
        control.disabled = false;
        if (selection !== previousSelection) return;
        notify("অবস্থান পাওয়া যায়নি। ব্রাউজারের লোকেশন অনুমতি দেখুন।");
      },
      { timeout: 7000, maximumAge: 30000 }
    );
  });
  const filter = $("result-filter");
  const applyFilter = () => {
    $("live-section").hidden = filter.value === "places";
    $("places-section").hidden = filter.value === "live";
    if (filter.value === "live") placeLayers.removeFrom(map);
    else placeLayers.addTo(map);
  };
  filter.addEventListener("change", applyFilter);
  addEventListener("pageshow", applyFilter);
  applyFilter();
  setupReportForm();
  setupSavedPoints();
  $("coordinates-panel").hidden = false;
  const coordinatesForm = $("coordinates-form");
  const coordinateStatus = $("coordinates-status");
  coordinatesForm.addEventListener("input", () => {
    coordinateStatus.textContent = "";
  });
  coordinatesForm.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain");
    const point = text && parsePointPair(text);
    if (!point) return;
    event.preventDefault();
    const [latitude, longitude] = point;
    coordinatesForm.elements.latitude.value = String(latitude);
    coordinatesForm.elements.longitude.value = String(longitude);
    coordinateStatus.textContent = "";
  });
  coordinatesForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const point = parsePoint(fields.get("latitude"), fields.get("longitude"));
    coordinateStatus.textContent = point ? "" : "অক্ষাংশ −৮৫ থেকে ৮৫ এবং দ্রাঘিমাংশ −১৮০ থেকে ১৮০ লিখুন।";
    if (!point) return;
    $("coordinates-panel").open = false;
    map.setView(point, homeZoom);
    void inspect(...point);
    $("lookup-status").focus();
  });
  if (sharedPoint) void inspect(...sharedPoint);
}

document.addEventListener("visibilitychange", () => {
  clearTimeout(liveTimer);
  if (document.hidden) {
    liveRequest?.abort();
    liveRequest = undefined;
  } else {
    void refreshLive();
  }
});
setupMap();
