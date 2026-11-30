// ---------- 1. Base layers ----------
const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors",
});

const imagery = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
  }
);

// ---------- 2. Map ----------
const map = L.map("map", {
  center: [7.8731, 80.7718], // Sri Lanka (fallback view)
  zoom: 8,
  layers: [osm], // default base layer
});

// ---------- 3. Helper: pick a label text from properties ----------
// Change the field names below to match your JSON attributes.
function getLabel(props = {}) {
  const keys = ["name", "Name", "NAME", "label", "Label", "id", "ID", "FID"];
  for (const k of keys) {
    if (props[k] !== undefined && props[k] !== null && props[k] !== "") return props[k];
  }
  // fallback: first property value
  const first = Object.values(props)[0];
  return first !== undefined ? first : "";
}

// ---------- 4. Overlay layers (empty groups, filled after loading) ----------
const boundaryLayer = L.geoJSON(null, {
  style: { color: "#d32f2f", weight: 3, fillColor: "#ff8a80", fillOpacity: 0.15 },
  onEachFeature: (feature, layer) => {
    const text = getLabel(feature.properties);
    if (text !== "") {
      // label shown in the middle of the polygon
      layer.bindTooltip(String(text), {
        permanent: true,
        direction: "center",
        className: "map-label boundary-label",
      });
    }
    layer.bindPopup(propsToTable(feature.properties));
  },
}).addTo(map);

const pointLayer = L.geoJSON(null, {
  pointToLayer: (feature, latlng) =>
    L.circleMarker(latlng, {
      radius: 7,
      color: "#ffffff",
      weight: 2,
      fillColor: "#1976d2",
      fillOpacity: 1,
    }),
  onEachFeature: (feature, layer) => {
    const text = getLabel(feature.properties);
    if (text !== "") {
      layer.bindTooltip(String(text), {
        permanent: true,
        direction: "right",
        offset: [8, 0],
        className: "map-label",
      });
    }
    layer.bindPopup(propsToTable(feature.properties));
  },
}).addTo(map);

// Build a small table for popups
function propsToTable(props = {}) {
  const rows = Object.entries(props)
    .map(([k, v]) => `<tr><td><b>${k}</b></td><td>${v}</td></tr>`)
    .join("");
  return `<table>${rows}</table>`;
}

// ---------- 5. Load the JSON files ----------
async function loadData() {
  try {
    const [boundary, points] = await Promise.all([
      fetch("boundary/boundary.json").then((r) => r.json()),
      fetch("points/point.json").then((r) => r.json()),
    ]);

    boundaryLayer.addData(boundary);
    pointLayer.addData(points);

    // zoom to the data
    const bounds = boundaryLayer.getBounds().extend(pointLayer.getBounds());
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [30, 30] });
  } catch (err) {
    console.error("Could not load data:", err);
    alert("Could not load the JSON files. Run the page with Live Server (not by double-clicking the file).");
  }
}
loadData();

// ---------- 6. Layer control (base layers + overlays) ----------
L.control
  .layers(
    { "OpenStreetMap": osm, "Imagery": imagery },
    { "Boundary": boundaryLayer, "Points": pointLayer },
    { collapsed: false }
  )
  .addTo(map);

L.control.scale({ imperial: false }).addTo(map);

// ---------- 7. Current location + live trip tracking ----------
const meIcon = L.divIcon({ className: "", html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });

let meMarker = null;
let accuracyCircle = null;
let tracking = false;
let watchId = null;
let wakeLock = null;
let followMe = true;          // map follows you while driving
let totalMeters = 0;
let lastPoint = null;

// the path you travel
const pathLine = L.polyline([], { color: "#ff6d00", weight: 5, opacity: 0.9 }).addTo(map);
let startMarker = null;

const trackBtn = document.getElementById("trackBtn");
const clearBtn = document.getElementById("clearBtn");
const locateBtn = document.getElementById("locateBtn");
const distEl = document.getElementById("dist");
const speedEl = document.getElementById("speed");

// Stop following if the user drags the map; resume when Start/My location is pressed
map.on("dragstart", () => (followMe = false));

function updatePosition(pos) {
  const { latitude, longitude, accuracy, speed } = pos.coords;
  const latlng = L.latLng(latitude, longitude);

  // marker + accuracy circle
  if (!meMarker) meMarker = L.marker(latlng, { icon: meIcon }).addTo(map);
  else meMarker.setLatLng(latlng);

  if (!accuracyCircle) accuracyCircle = L.circle(latlng, { radius: accuracy, color: "#1a73e8", weight: 1, fillOpacity: 0.1 }).addTo(map);
  else accuracyCircle.setLatLng(latlng).setRadius(accuracy);

  // speed (m/s -> km/h)
  speedEl.textContent = speed != null ? Math.round(speed * 3.6) + " km/h" : "-- km/h";

  if (tracking) {
    // ignore very inaccurate GPS fixes
    if (accuracy <= 50) {
      if (lastPoint) {
        const d = map.distance(lastPoint, latlng);
        if (d < 3) return;               // ignore tiny jitter while standing still
        totalMeters += d;
      } else {
        startMarker = L.marker(latlng).addTo(map).bindTooltip("Start", { permanent: true, direction: "top" });
      }
      pathLine.addLatLng(latlng);
      lastPoint = latlng;
      distEl.textContent = (totalMeters / 1000).toFixed(2) + " km";
    }
  }

  if (followMe) map.setView(latlng, Math.max(map.getZoom(), 16));
}

function onError(err) {
  alert("Location error: " + err.message + "\nAllow location access and use HTTPS or localhost.");
}

// one-time "where am I"
locateBtn.addEventListener("click", () => {
  followMe = true;
  navigator.geolocation.getCurrentPosition(updatePosition, onError, { enableHighAccuracy: true });
});

// keep the screen on during the trip (supported on most phones)
async function keepAwake() {
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
}
document.addEventListener("visibilitychange", () => { if (tracking && document.visibilityState === "visible") keepAwake(); });

function startTrip() {
  if (!navigator.geolocation) return alert("Geolocation is not supported by this browser.");
  tracking = true;
  followMe = true;
  trackBtn.textContent = "■ Stop trip";
  trackBtn.classList.add("active");
  watchId = navigator.geolocation.watchPosition(updatePosition, onError, {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 20000,
  });
  keepAwake();
}

function stopTrip() {
  tracking = false;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (wakeLock) { wakeLock.release(); wakeLock = null; }
  trackBtn.textContent = "▶ Start trip";
  trackBtn.classList.remove("active");
  if (pathLine.getLatLngs().length > 1) map.fitBounds(pathLine.getBounds(), { padding: [40, 40] });
}

trackBtn.addEventListener("click", () => (tracking ? stopTrip() : startTrip()));

clearBtn.addEventListener("click", () => {
  pathLine.setLatLngs([]);
  if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
  totalMeters = 0;
  lastPoint = null;
  distEl.textContent = "0.00 km";
});

// show the path in the layer control too
L.control.layers(null, { "My path": pathLine }, { collapsed: false, position: "topleft" }).addTo(map);
