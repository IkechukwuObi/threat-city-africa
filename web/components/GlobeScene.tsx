'use client';

import { Html, OrbitControls, Stars } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import gsap from 'gsap';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import ThreeGlobe from 'three-globe';
import { SEVERITY_COLOR, SEVERITY_LABEL, categoryColor, place } from '@/lib/events';
import { logScale } from '@/lib/format';
import type { Latest, ThreatEvent } from '@/lib/types';

type Feature = { type: 'Feature'; properties: { iso2: string; name: string; continent: string }; geometry: unknown };

const AMBER = '#ffb547';
const CYAN = '#4fd8ff';
const FOCUS = { lat: -14, lng: 24 }; // Africa, leaning south towards Johannesburg
const IDLE_ALT = 2.05;
const MAX_ARCS = 24;

export type Focus = { lat: number; lng: number; alt: number; key: string };

function useGeo() {
  const [geo, setGeo] = useState<{ africa: Feature[]; world: Feature[] } | null>(null);
  useEffect(() => {
    Promise.all([fetch('/geo/africa.json').then((r) => r.json()), fetch('/geo/world.json').then((r) => r.json())])
      .then(([a, w]) => setGeo({ africa: a.features, world: w.features }))
      .catch(() => setGeo({ africa: [], world: [] }));
  }, []);
  return geo;
}

function makeGlobeMaterial() {
  const loader = new THREE.TextureLoader();
  const night = loader.load('/textures/earth-night.jpg');
  night.colorSpace = THREE.SRGBColorSpace;
  night.anisotropy = 8;
  const bump = loader.load('/textures/earth-topology.png');
  return new THREE.MeshPhongMaterial({
    color: new THREE.Color('#0a1222'),
    emissive: new THREE.Color('#ffd49a'),
    emissiveMap: night,
    emissiveIntensity: 1.15,
    bumpMap: bump,
    bumpScale: 2,
    specular: new THREE.Color('#12304d'),
    shininess: 6,
  });
}

type Ring = { lat: number; lng: number; color: string; big: boolean; fast: boolean };

function Globe({
  data,
  events,
  selectedId,
  onReady,
}: {
  data: Latest;
  events: ThreatEvent[];
  selectedId: string | null;
  onReady: (g: ThreeGlobe) => void;
}) {
  const geo = useGeo();
  const globe = useMemo(
    () =>
      new ThreeGlobe({ animateIn: false })
        .globeMaterial(makeGlobeMaterial())
        .showAtmosphere(true)
        .atmosphereColor('#4fb6ff')
        .atmosphereAltitude(0.24),
    [],
  );

  useEffect(() => onReady(globe), [globe, onReady]);

  // Quiet country lines, Africa as a dot matrix and South Africa raised as the home of the sensor.
  useEffect(() => {
    if (!geo) return;
    globe
      .polygonsData([...geo.world, ...geo.africa])
      .polygonAltitude((f: object) => ((f as Feature).properties.iso2 === 'ZA' ? 0.014 : 0.003))
      .polygonCapColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA' ? 'rgba(255,181,71,0.18)' : 'rgba(0,0,0,0)',
      )
      .polygonSideColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA' ? 'rgba(255,181,71,0.45)' : 'rgba(0,0,0,0)',
      )
      .polygonStrokeColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA'
          ? AMBER
          : (f as Feature).properties.continent === 'Africa'
            ? 'rgba(79,216,255,0.35)'
            : 'rgba(120,170,220,0.08)',
      )
      .polygonsTransitionDuration(0)
      .hexPolygonsData(geo.africa)
      .hexPolygonResolution(3)
      .hexPolygonMargin(0.66)
      .hexPolygonUseDots(true)
      .hexPolygonAltitude(0.005)
      .hexPolygonColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA' ? 'rgba(255,196,110,0.9)' : 'rgba(79,216,255,0.3)',
      );
  }, [geo, globe]);

  // Where malicious IPs come from, as a low heat glow on the surface (no pillars), plus the flows
  // from the leading source countries towards Johannesburg as fine arcs.
  useEffect(() => {
    const arcs = data.arcs.slice(0, MAX_ARCS);
    const maxAttacks = Math.max(1, ...arcs.map((a) => a.attacks));
    const top = data.countries.slice(0, 80);
    const maxSources = Math.max(1, ...top.map((c) => c.sources));
    const africa = new Set(data.africa.map((c) => c.iso2));
    globe
      .pointsData([])
      .heatmapsData([top])
      .heatmapPoints((d: object) => d as object[])
      .heatmapPointLat('lat')
      .heatmapPointLng('lng')
      .heatmapPointWeight((c: object) => Math.log1p((c as Latest['countries'][0]).sources) / Math.log1p(maxSources))
      .heatmapBandwidth(3.6)
      .heatmapColorSaturation(2.2)
      .heatmapBaseAltitude(0.004)
      .heatmapTopAltitude(0.004)
      .heatmapColorFn(() => (t: number) => {
        // transparent, through ember, to a hot amber core
        const a = Math.min(0.85, Math.max(0, (t - 0.08) * 1.25));
        const g = Math.round(60 + 140 * t);
        return `rgba(255,${g},${Math.round(70 * t)},${a})`;
      })
      .heatmapsTransitionDuration(0)
      .arcsData(arcs)
      // Each arc carries the colour of its country's leading attack type and fades in towards
      // Johannesburg, so the flows read as converging on South Africa.
      .arcColor((a: object) => {
        const n = parseInt(categoryColor((a as Latest['arcs'][0]).category).slice(1), 16);
        const rgb = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
        return [`rgba(${rgb},0)`, `rgba(${rgb},${africa.has((a as Latest['arcs'][0]).iso2) ? 0.95 : 0.8})`];
      })
      .arcStroke((a: object) => logScale((a as Latest['arcs'][0]).attacks, maxAttacks, 0.06, 0.55))
      .arcAltitudeAutoScale(0.42)
      .arcDashLength(0.4)
      .arcDashGap(1.4)
      .arcDashInitialGap(() => Math.random() * 2)
      .arcDashAnimateTime((a: object) => 3200 - logScale((a as Latest['arcs'][0]).attacks, maxAttacks, 0, 1400))
      .arcsTransitionDuration(0);
  }, [data, globe]);

  // Events pulse where they happen; the selected one pulses bigger and faster.
  useEffect(() => {
    const rings: Ring[] = [
      { lat: data.viewpoint.lat, lng: data.viewpoint.lng, color: AMBER, big: true, fast: false },
      ...events
        .filter((e) => !e.global && e.lat != null && e.lng != null)
        .map((e) => ({
          lat: e.lat as number,
          lng: e.lng as number,
          color: SEVERITY_COLOR[e.severity],
          big: e.id === selectedId,
          fast: e.id === selectedId || e.severity === 'critical',
        })),
    ];
    const rgba = (hex: string, a: number) => {
      const n = parseInt(hex.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, a)})`;
    };
    globe
      .ringsData(rings)
      .ringColor((r: object) => (t: number) => rgba((r as Ring).color, 1 - t))
      .ringMaxRadius((r: object) => ((r as Ring).color === AMBER && (r as Ring).big ? 8 : (r as Ring).big ? 6 : 3))
      .ringPropagationSpeed((r: object) => ((r as Ring).fast ? 3 : 1.6))
      .ringRepeatPeriod((r: object) => ((r as Ring).fast ? 520 : 1300));
  }, [data, events, selectedId, globe]);

  return <primitive object={globe} />;
}

/** HTML pinned to the globe that fades, and stops taking clicks, when it turns away. */
function Pinned({
  globe,
  lat,
  lng,
  alt = 0.04,
  interactive = false,
  children,
}: {
  globe: ThreeGlobe | null;
  lat: number;
  lng: number;
  alt?: number;
  interactive?: boolean;
  children: React.ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  const { camera } = useThree();
  const pos = useMemo(() => {
    if (!globe) return null;
    const p = globe.getCoords(lat, lng, alt);
    return new THREE.Vector3(p.x, p.y, p.z);
  }, [globe, lat, lng, alt]);
  const world = useMemo(() => new THREE.Vector3(), []);
  const groupRef = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!pos || !el.current || !groupRef.current) return;
    groupRef.current.getWorldPosition(world);
    const facing = world.clone().normalize().dot(camera.position.clone().sub(world).normalize());
    const o = Math.min(1, Math.max(0, (facing - 0.15) * 3));
    el.current.style.opacity = String(o);
    el.current.style.pointerEvents = interactive && o > 0.5 ? 'auto' : 'none';
  });
  if (!pos) return null;
  return (
    <group ref={groupRef} position={pos}>
      <Html center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={el}>{children}</div>
      </Html>
    </group>
  );
}

function Rig({ globe, focus }: { globe: ThreeGlobe | null; focus: Focus | null }) {
  const { camera } = useThree();
  const [rotate, setRotate] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tween = useRef<gsap.core.Tween | null>(null);
  const intro = useRef(false);

  const fly = (lat: number, lng: number, alt: number, duration: number, from?: THREE.Vector3) => {
    if (!globe) return;
    const p = globe.getCoords(lat, lng, alt);
    const target = new THREE.Vector3(p.x, p.y, p.z).multiplyScalar(0.01);
    const start = (from ?? camera.position).clone();
    if (from) camera.position.copy(from);
    tween.current?.kill();
    const s = { t: 0 };
    tween.current = gsap.to(s, {
      t: 1,
      duration,
      ease: 'power3.inOut',
      onUpdate: () => {
        // travel along the sphere, not through it, so it feels like flying
        const r = THREE.MathUtils.lerp(start.length(), target.length(), s.t);
        camera.position.copy(start.clone().lerp(target, s.t).normalize().multiplyScalar(r));
        camera.lookAt(0, 0, 0);
      },
    });
  };

  const rest = (ms: number) => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => setRotate(true), ms);
  };

  useEffect(() => {
    if (!globe || intro.current) return;
    intro.current = true;
    const f = globe.getCoords(18, -55, 6.5);
    fly(FOCUS.lat, FOCUS.lng, IDLE_ALT, 4.2, new THREE.Vector3(f.x, f.y, f.z).multiplyScalar(0.01));
    rest(9000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globe]);

  useEffect(() => {
    if (!globe || !focus) return;
    setRotate(false);
    fly(focus.lat, focus.lng, focus.alt, 1.8);
    rest(16000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globe, focus?.key]);

  return (
    <OrbitControls
      enablePan={false}
      enableDamping
      dampingFactor={0.06}
      rotateSpeed={0.45}
      zoomSpeed={0.6}
      minDistance={1.35}
      maxDistance={6}
      autoRotate={rotate}
      autoRotateSpeed={0.4}
      onStart={() => {
        tween.current?.kill();
        setRotate(false);
      }}
      onEnd={() => rest(12000)}
    />
  );
}

export default function GlobeScene({
  data,
  events,
  headline,
  selectedId,
  focus,
  onSelect,
}: {
  data: Latest;
  events: ThreatEvent[];
  headline: string[];
  selectedId: string | null;
  focus: Focus | null;
  onSelect: (id: string) => void;
}) {
  const [globe, setGlobe] = useState<ThreeGlobe | null>(null);
  // Events in the same country share a centroid, so fan them out a little.
  const seen = new Map<string, number>();
  const pins = events
    .filter((e) => !e.global && e.lat != null && e.lng != null)
    .map((e) => {
      const k = `${e.lat},${e.lng}`;
      const i = seen.get(k) ?? 0;
      seen.set(k, i + 1);
      return { e, lat: (e.lat as number) + (i ? 1.6 * Math.sin(i * 2.1) : 0), lng: (e.lng as number) + 2.2 * i };
    });
  return (
    <Canvas
      className="scene"
      dpr={[1, 1.75]}
      gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
      camera={{ fov: 42, near: 0.01, far: 200, position: [0, 0, 4] }}
    >
      <color attach="background" args={['#03060d']} />
      <ambientLight intensity={0.55} color="#6fa8ff" />
      <directionalLight position={[3, 2, 4]} intensity={1.0} color="#cfe6ff" />
      <directionalLight position={[-4, -1, -3]} intensity={0.3} color={CYAN} />
      <Stars radius={60} depth={40} count={4200} factor={2.6} saturation={0.15} fade speed={0.25} />
      <group scale={0.01}>
        <Globe data={data} events={events} selectedId={selectedId} onReady={setGlobe} />
        <Pinned globe={globe} lat={data.viewpoint.lat} lng={data.viewpoint.lng} alt={0.06}>
          <div className="tag tag-home">
            <span className="tag-dot" />
            <span>
              <b>Threat City</b>
              <i>Johannesburg vantage point</i>
            </span>
          </div>
        </Pinned>
        {pins.map(({ e, lat, lng }) => {
          const n = headline.indexOf(e.id) + 1;
          return (
            <Pinned key={e.id} globe={globe} lat={lat} lng={lng} alt={0.02} interactive>
              <button
                type="button"
                className={`mk mk-${e.severity} ${n ? 'mk-top' : ''} ${e.id === selectedId ? 'mk-on' : ''}`}
                onClick={() => onSelect(e.id)}
                aria-label={`${e.title}. ${SEVERITY_LABEL[e.severity]}, ${place(e)}. Open the briefing and fly in.`}
              >
                <span className="mk-ring" aria-hidden />
                <span className="mk-ring mk-ring-late" aria-hidden />
                <span className="mk-core" aria-hidden>
                  {n ? n : ''}
                </span>
                <span className="mk-tip" aria-hidden>
                  <b>{e.title}</b>
                  <small>
                    {SEVERITY_LABEL[e.severity]}, {place(e)}
                  </small>
                </span>
              </button>
            </Pinned>
          );
        })}
      </group>
      <Rig globe={globe} focus={focus} />
      <EffectComposer multisampling={4}>
        <Bloom mipmapBlur intensity={0.9} luminanceThreshold={0.35} luminanceSmoothing={0.2} radius={0.72} />
        <Vignette eskil={false} offset={0.25} darkness={0.7} />
      </EffectComposer>
    </Canvas>
  );
}
