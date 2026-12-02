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
const digits = new Intl.NumberFormat("bn-BD", { maximumFractionDigits: 5, useGrouping: false });
const date = new Intl.DateTimeFormat("bn-BD", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });
const distance = (meters) => digits.format(meters) + " মিটার";
let map;
let resultLayers;
let selection;
let activeRequest;
let toastTimer;

function notify(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4500);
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

function showPlaces(id, places, symbol, tone, label, radius) {
  const container = $(id);
  if (!places.length) {
    container.replaceChildren(element("p", digits.format(radius / 1000) + " কিমির মধ্যে ম্যাপে তালিকাভুক্ত " + label + " পাওয়া যায়নি।"));
    return;
  }
  const list = element("ul", "");
  for (const place of places) {
    const title = place.name || label;
    const entry = element("li", "");
    const button = element("button", title);
    button.type = "button";
    const detail = distance(place.distance) + (place.access === "customers" ? " · গ্রাহকদের জন্য" : "");
    entry.append(button, element("small", detail));
    list.append(entry);
    const marker = makeMarker([place.lat, place.lon], symbol, tone, title, resultLayers);
    const popup = element("div", title + " · " + detail);
    marker.bindPopup(popup);
    button.addEventListener("click", () => {
      map.panTo(marker.getLatLng());
      marker.openPopup();
      if (innerWidth <= 760) $("map-panel").scrollIntoView({ block: "nearest" });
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

function showDetails({ map: details, power, directory, searchRadius, roadRadius }) {
  $("power-result").textContent = power.status === "reported"
    ? "কাছাকাছি বিদ্যুৎ বিভ্রাটের একটি সক্রিয় রিপোর্ট আছে। রিপোর্টের সময় " + date.format(power.at) + "।"
    : "বিদ্যুৎ আছে কি না যাচাই করার মতো লাইভ তথ্য নেই।";
  if (!details) {
    for (const id of ["pharmacy-result", "toilet-result", "road-result"]) $(id).textContent = "ম্যাপের তথ্যসূত্রে এখন সংযোগ হচ্ছে না।";
    showDirectory(directory);
    $("lookup-status").textContent = "ম্যাপের ফল অসম্পূর্ণ";
    $("retry-lookup").hidden = false;
    return;
  }
  showPlaces("pharmacy-result", details.pharmacy, "medical", "green", "ফার্মেসি", searchRadius);
  showDirectory(directory);
  showPlaces("toilet-result", details.toilets, "toilet", "teal", "টয়লেট", searchRadius);
  const road = details.road;
  const roadLabel = road?.type === "paved" ? "পাকা রাস্তা" : road?.type === "unpaved" ? "কাঁচা রাস্তা" : "রাস্তার ধরন ম্যাপে উল্লেখ নেই";
  $("road-result").textContent = road
    ? (road.name ? road.name + " · " : "") + roadLabel + " · " + distance(road.distance) + " দূরে"
    : distance(roadRadius) + " এর মধ্যে ম্যাপে কোনো পথ বা রাস্তা পাওয়া যায়নি।";
  $("lookup-status").textContent = "লোকেশনের তথ্য";
  if (details.source === "snapshot") {
    $("map-source-date").textContent = " সংরক্ষিত ম্যাপের তারিখ " + new Intl.DateTimeFormat("bn-BD", { dateStyle: "long", timeZone: "UTC" }).format(new Date(details.snapshotDate)) + "।";
  }
}

async function inspect(latitude, longitude) {
  const lon = ((longitude + 180) % 360 + 360) % 360 - 180;
  selection = [latitude, lon];
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  resultLayers.clearLayers();
  map.closePopup();
  makeMarker(selection, "pin", "blue", "নির্বাচিত জায়গা", resultLayers);
  $("coordinates").textContent = digits.format(latitude) + ", " + digits.format(lon);
  $("lookup-status").textContent = "তথ্য খোঁজা হচ্ছে…";
  $("map-source-date").textContent = "";
  $("results").hidden = false;
  $("welcome").hidden = true;
  $("retry-lookup").hidden = true;
  for (const id of ["pharmacy-result", "toilet-result", "road-result", "power-result"]) $(id).textContent = "তথ্য খোঁজা হচ্ছে…";
  try {
    const params = new URLSearchParams({ lat: latitude.toFixed(5), lon: lon.toFixed(5) });
    const response = await fetch("/api/location?" + params, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)])
    });
    if (!response.ok) throw new Error("Lookup failed");
    const result = await response.json();
    if (!controller.signal.aborted) showDetails(result);
  } catch {
    if (controller.signal.aborted) return;
    for (const id of ["pharmacy-result", "toilet-result", "road-result", "power-result"]) $(id).textContent = "তথ্য পাওয়া যায়নি।";
    $("lookup-status").textContent = "লোকেশনের তথ্য আনা যায়নি";
    $("retry-lookup").hidden = false;
  }
}

function setupMap() {
  if (!globalThis.L) {
    $("map-failure").hidden = false;
    $("pick-center").disabled = true;
    $("retry-map").addEventListener("click", () => location.reload(), { once: true });
    return;
  }
  map = L.map("map", { zoomControl: false, minZoom: 3, maxZoom: 19 }).setView(home, homeZoom);
  map.attributionControl.setPrefix(false);
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  let tileLoaded = false;
  tiles.on("tileload", () => { tileLoaded = true; $("map-failure").hidden = true; });
  tiles.on("load", () => { $("map-failure").hidden = tileLoaded; });
  $("retry-map").addEventListener("click", () => { tileLoaded = false; tiles.redraw(); });
  resultLayers = L.layerGroup().addTo(map);
  map.on("click", ({ latlng }) => { void inspect(latlng.lat, latlng.lng); });
  $("pick-center").addEventListener("click", () => {
    const { lat, lng } = map.getCenter();
    void inspect(lat, lng);
  });
  $("retry-lookup").addEventListener("click", () => { if (selection) void inspect(...selection); });
  $("home").addEventListener("click", () => map.setView(home, homeZoom));
  $("zoom-in").addEventListener("click", () => map.zoomIn());
  $("zoom-out").addEventListener("click", () => map.zoomOut());
  $("locate").addEventListener("click", () => {
    if (!navigator.geolocation) return notify("এই ব্রাউজারে অবস্থান পাওয়া যাচ্ছে না।");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        map.setView([coords.latitude, coords.longitude], 16);
        void inspect(coords.latitude, coords.longitude);
      },
      () => notify("অবস্থান পাওয়া যায়নি। ব্রাউজারের লোকেশন অনুমতি দেখুন।"),
      { timeout: 7000, maximumAge: 30000 }
    );
  });
}

setupMap();
