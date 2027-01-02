import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";

type Point = { name: string; latitude: number; longitude: number };
export type Host = {
  id: number;
  name: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  distance_km: number | null;
  current_placement?: boolean;
  /** Deployed view: how many deployed interns this company has. */
  interns_count?: number;
  eligible_opportunities?: {
    id: number;
    title: string;
    available_slots: number;
    moa_expires_on: string;
  }[];
};
/** A deployed intern: home location (coordinators and admins only) and the company they are assigned to. */
export type Intern = {
  placement_id: number;
  name: string;
  host_id: number;
  latitude: number | null;
  longitude: number | null;
  distance_km: number | null;
};
export type MapData = {
  student: Point | null;
  hosts: Host[];
  interns?: Intern[];
  view?: "deployed" | "all";
};
export type Band = "near" | "mid" | "far" | "none";
export type MapHandle = {
  fit: () => void;
  home: () => void;
  zoom: (by: 1 | -1) => void;
  focus: (host: Host) => void;
};
type Placed = Host & { latitude: number; longitude: number };

export const bandOf = (km: number | null): Band =>
  km === null ? "none" : km < 5 ? "near" : km <= 10 ? "mid" : "far";

const isPlaced = (host: Host): host is Placed => host.latitude !== null && host.longitude !== null;
/** Markers closer than this (in pixels) are drawn as one, with their number. */
const GROUP_PX = 36;
/** From this zoom, companies at the very same address stand in a ring around it instead of on top of each other. */
const FAN_ZOOM = 14;
const HOUSE =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z"/></svg>';

/** Names come from records, so they are always added as text, never as HTML. */
function text(value: string, detail = "") {
  const box = document.createElement("span");
  const name = document.createElement("strong");
  name.textContent = value;
  box.append(name);
  if (detail) {
    const more = document.createElement("span");
    more.textContent = detail;
    box.append(more);
  }
  return box;
}

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The map itself. It is created once and only its markers change, so switching views or filters never flashes. Rings at
 * 5 and 10 km around the home make the distances readable on the map.
 */
export function MapCanvas({
  counts,
  data,
  visible,
  start,
  selected,
  highlighted,
  covered,
  homeLabel,
  onSelect,
  onTiles,
  onError,
  handle,
}: {
  /** Markers show how many students each company has. */
  counts: boolean;
  data: MapData | null;
  visible: Host[];
  /** The company the map opens on, instead of all of them. */
  start: number | null;
  selected: number | null;
  highlighted: number | null;
  /** Height in pixels at the bottom that the phone sheet covers. */
  covered: number;
  homeLabel: string;
  onSelect: (id: number | null) => void;
  onTiles: (working: boolean) => void;
  onError: (message: string) => void;
  handle: Ref<MapHandle>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ L: typeof Leaflet; map: Leaflet.Map } | null>(null);
  const [zoom, setZoom] = useState(9);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const elements = useRef(new Map<number, HTMLElement>());
  const callbacks = useRef({ onSelect, onTiles, onError });
  const under = useRef(covered);
  useEffect(() => {
    callbacks.current = { onSelect, onTiles, onError };
    under.current = covered;
  });

  useEffect(() => {
    let mounted = true;
    let map: Leaflet.Map | null = null;
    let observer: ResizeObserver | null = null;
    import("leaflet")
      .then((L) => {
        if (!mounted || !container.current) return;
        map = L.map(container.current, { zoomControl: false }).setView([7.45, 125.8], 10);
        map.attributionControl.setPrefix(false);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        })
          .on("tileerror", () => callbacks.current.onTiles(false))
          .on("tileload", () => callbacks.current.onTiles(true))
          .addTo(map);
        layer.current = L.layerGroup().addTo(map);
        map.on("zoomend", () => map && setZoom(map.getZoom()));
        map.on("click", () => callbacks.current.onSelect(null));
        observer = new ResizeObserver(() => map?.invalidateSize({ pan: false }));
        observer.observe(container.current);
        setZoom(map.getZoom());
        setReady({ L, map });
      })
      .catch((cause: Error) => mounted && callbacks.current.onError(cause.message));
    return () => {
      mounted = false;
      observer?.disconnect();
      map?.remove();
      layer.current = null;
    };
  }, []);

  const show = useCallback(
    (points: [number, number][], maxZoom: number, jump = false) => {
      if (!ready || !points.length) return;
      ready.map.fitBounds(ready.L.latLngBounds(points), {
        paddingTopLeft: [56, 64],
        paddingBottomRight: [64, 48 + under.current],
        maxZoom,
        animate: !jump && !calm(),
      });
    },
    [ready],
  );
  const everything = useCallback(
    (hosts: Host[]) => {
      const points = hosts
        .filter(isPlaced)
        .map((host): [number, number] => [host.latitude, host.longitude]);
      if (data?.student) points.push([data.student.latitude, data.student.longitude]);
      const shown = new Set(hosts.map((host) => host.id));
      (data?.interns ?? []).forEach((intern) => {
        if (intern.latitude !== null && intern.longitude !== null && shown.has(intern.host_id))
          points.push([intern.latitude, intern.longitude]);
      });
      return points;
    },
    [data],
  );

  useImperativeHandle(
    handle,
    () => ({
      fit: () => show(everything(visible), 14),
      home: () => {
        if (data?.student) show([[data.student.latitude, data.student.longitude]], 14);
      },
      zoom: (by) => ready?.map.setZoom(ready.map.getZoom() + by, { animate: !calm() }),
      focus: (host) => {
        if (!isPlaced(host)) return;
        // With a known home, the whole way from home to the company is shown.
        const points: [number, number][] = [[host.latitude, host.longitude]];
        if (data?.student) points.push([data.student.latitude, data.student.longitude]);
        show(points, Math.max(ready?.map.getZoom() ?? 0, 15));
      },
    }),
    [data, everything, ready, show, visible],
  );

  // New data: show all of it, or the way from home to the company that was asked for.
  useEffect(() => {
    if (!data) return;
    const asked = data.hosts.filter((host) => host.id === start && isPlaced(host));
    show(everything(asked.length ? asked : data.hosts), asked.length ? 16 : 14, true);
  }, [data, everything, show, start]);

  useEffect(() => {
    const group = layer.current;
    if (!ready || !group || !data) return;
    const { L, map } = ready;
    group.clearLayers();
    elements.current.clear();
    const deployed = counts;
    const icon = (className: string, size: number, html: string | number = "") =>
      L.divIcon({
        className: `im-pin ${className}`,
        html: `<span>${html}</span>`,
        iconSize: [size, size],
      });
    const mark = (at: Leaflet.LatLngExpression, look: Leaflet.DivIcon, name: string, front = 0) => {
      const marker = L.marker(at, { icon: look, zIndexOffset: front }).addTo(group);
      marker.getElement()?.setAttribute("aria-label", name);
      return marker;
    };

    const home = data.student;
    if (home) {
      const at: [number, number] = [home.latitude, home.longitude];
      (
        [
          [10, "im-ring im-ring-mid"],
          [5, "im-ring im-ring-near"],
        ] as const
      ).forEach(([km, className]) => {
        const ring = L.circle(at, { radius: km * 1000, className, interactive: false });
        ring.addTo(group);
        L.marker([ring.getBounds().getNorth(), home.longitude], {
          icon: L.divIcon({ className: "im-ring-label", html: `<span>${km} km</span>` }),
          interactive: false,
          keyboard: false,
        }).addTo(group);
      });
      const chosen = visible.find((host) => host.id === selected);
      if (chosen && isPlaced(chosen))
        L.polyline([at, [chosen.latitude, chosen.longitude]], {
          className: "im-way im-way-on",
          interactive: false,
        }).addTo(group);
      mark(at, icon("im-home", 32, HOUSE), homeLabel, 500).bindTooltip(text(homeLabel), {
        direction: "top",
        offset: [0, -16],
      });
    }

    // Deployed view: each intern's saved home, joined to their company.
    const shown = new Map(visible.map((host) => [host.id, host]));
    (data.interns ?? []).forEach((intern) => {
      const host = shown.get(intern.host_id);
      if (!host || intern.latitude === null || intern.longitude === null) return;
      const at: [number, number] = [intern.latitude, intern.longitude];
      const on = host.id === selected;
      if (isPlaced(host))
        L.polyline([at, [host.latitude, host.longitude]], {
          className: on ? "im-way im-way-on" : "im-way",
          interactive: false,
        }).addTo(group);
      mark(at, icon("im-intern", 14), `${intern.name}: saved home location`)
        .bindTooltip(text(intern.name, "Saved home location"), {
          direction: "top",
          offset: [0, -8],
        })
        .on("click", () => callbacks.current.onSelect(host.id));
    });

    const groups: { x: number; y: number; hosts: Placed[] }[] = [];
    visible.filter(isPlaced).forEach((host) => {
      const { x, y } = map.project([host.latitude, host.longitude], zoom);
      const near = groups.find((one) => Math.hypot(one.x - x, one.y - y) < GROUP_PX);
      if (near) near.hosts.push(host);
      else groups.push({ x, y, hosts: [host] });
    });
    const single = (host: Placed, at: Leaflet.LatLngExpression) => {
      const on = host.id === selected;
      const count = deployed ? (host.interns_count ?? 0) : null;
      const size = (count === null ? 22 : 30) + (on ? 8 : 0);
      const detail =
        count !== null
          ? `${count} ${count === 1 ? "student" : "students"}`
          : host.distance_km !== null
            ? `${host.distance_km.toFixed(1)} km from home`
            : host.city;
      const marker = mark(
        at,
        icon(
          `im-host im-${deployed ? "far" : bandOf(host.distance_km)}${on ? " im-on" : ""}`,
          size,
          count ?? "",
        ),
        [host.name, detail].filter(Boolean).join(", "),
        on ? 1000 : 0,
      );
      marker
        .bindTooltip(text(host.name, detail), {
          direction: "top",
          offset: [0, -size / 2],
          permanent: on,
        })
        .on("click", () => callbacks.current.onSelect(host.id));
      const element = marker.getElement();
      if (element) elements.current.set(host.id, element);
    };
    groups.forEach(({ hosts }) => {
      const [first] = hosts;
      if (!first) return;
      if (hosts.length === 1) return single(first, [first.latitude, first.longitude]);
      const places = hosts.map((host) => map.project([host.latitude, host.longitude], 18));
      const together = places.every(
        (place) => Math.hypot(place.x - places[0]!.x, place.y - places[0]!.y) < GROUP_PX,
      );
      if ((together && zoom >= FAN_ZOOM) || zoom >= 18) {
        const centre = map.project([first.latitude, first.longitude], zoom);
        const reach = Math.max(24, hosts.length * 7);
        hosts.forEach((host, index) => {
          const turn = (2 * Math.PI * index) / hosts.length - Math.PI / 2;
          const spot = L.point(
            centre.x + reach * Math.cos(turn),
            centre.y + reach * Math.sin(turn),
          );
          single(host, map.unproject(spot, zoom));
        });
        return;
      }
      const chosen = hosts.find((host) => host.id === selected);
      const rest = hosts.filter((host) => host !== chosen);
      if (chosen) single(chosen, [chosen.latitude, chosen.longitude]);
      if (rest.length === 1) return single(rest[0]!, [rest[0]!.latitude, rest[0]!.longitude]);
      const total = deployed
        ? rest.reduce((sum, host) => sum + (host.interns_count ?? 0), 0)
        : rest.length;
      const bounds = L.latLngBounds(
        rest.map((host): [number, number] => [host.latitude, host.longitude]),
      );
      const name = `${rest.length} companies`;
      const detail = deployed ? `${total} students. Click to zoom in` : "Click to zoom in";
      mark(bounds.getCenter(), icon("im-group", 38, total), `${name}. ${detail}`, 200)
        .bindTooltip(text(name, detail), { direction: "top", offset: [0, -20] })
        .on("click", () =>
          map.fitBounds(bounds, {
            paddingTopLeft: [56, 64],
            paddingBottomRight: [64, 48 + under.current],
            maxZoom: Math.max(FAN_ZOOM + 1, map.getZoom() + 1),
            animate: !calm(),
          }),
        );
    });
  }, [data, homeLabel, ready, selected, visible, zoom]);

  // Pointing at a row in the list lights up its marker, without drawing the map again.
  useEffect(() => {
    const element = highlighted === null ? null : elements.current.get(highlighted);
    element?.classList.add("im-lit");
    return () => element?.classList.remove("im-lit");
  }, [highlighted]);

  return (
    <div
      ref={container}
      role="region"
      aria-label="Map of companies"
      className="absolute inset-0 z-0"
    />
  );
}
