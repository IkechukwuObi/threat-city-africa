'use client';

import { Html, OrbitControls, Stars } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, ChromaticAberration, EffectComposer, Noise, Vignette } from '@react-three/postprocessing';
import gsap from 'gsap';
import { BlendFunction } from 'postprocessing';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import ThreeGlobe from 'three-globe';
import { logScale } from '@/lib/format';
import type { Latest } from '@/lib/types';

type Feature = { type: 'Feature'; properties: { iso2: string; name: string; continent: string }; geometry: unknown };

const AMBER = '#ffb547';
const CORAL = '#ff4f6a';
const CYAN = '#4fd8ff';
const FOCUS = { lat: -14, lng: 24 }; // Africa, leaning south towards Johannesburg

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
    color: new THREE.Color('#071222'),
    emissive: new THREE.Color('#ffd49a'),
    emissiveMap: night,
    emissiveIntensity: 1.35,
    bumpMap: bump,
    bumpScale: 3,
    specular: new THREE.Color('#12304d'),
    shininess: 8,
  });
}

function Globe({ data, onReady }: { data: Latest; onReady: (g: ThreeGlobe) => void }) {
  const geo = useGeo();
  const globe = useMemo(() => {
    const g = new ThreeGlobe({ animateIn: false })
      .globeMaterial(makeGlobeMaterial())
      .showAtmosphere(true)
      .atmosphereColor('#3fb8ff')
      .atmosphereAltitude(0.22);
    return g;
  }, []);

  useEffect(() => onReady(globe), [globe, onReady]);

  // Country outlines, Africa dot matrix and South Africa raised as the heart of the city.
  useEffect(() => {
    if (!geo) return;
    const polys = [...geo.world, ...geo.africa];
    globe
      .polygonsData(polys)
      .polygonAltitude((f: object) => ((f as Feature).properties.iso2 === 'ZA' ? 0.018 : 0.004))
      .polygonCapColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA'
          ? 'rgba(255,181,71,0.22)'
          : (f as Feature).properties.continent === 'Africa'
            ? 'rgba(79,216,255,0.035)'
            : 'rgba(0,0,0,0)',
      )
      .polygonSideColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA' ? 'rgba(255,181,71,0.55)' : 'rgba(79,216,255,0.04)',
      )
      .polygonStrokeColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA'
          ? AMBER
          : (f as Feature).properties.continent === 'Africa'
            ? 'rgba(79,216,255,0.55)'
            : 'rgba(120,170,220,0.16)',
      )
      .polygonsTransitionDuration(0)
      .hexPolygonsData(geo.africa)
      .hexPolygonResolution(3)
      .hexPolygonMargin(0.62)
      .hexPolygonUseDots(true)
      .hexPolygonAltitude((f: object) => ((f as Feature).properties.iso2 === 'ZA' ? 0.02 : 0.006))
      .hexPolygonColor((f: object) =>
        (f as Feature).properties.iso2 === 'ZA' ? 'rgba(255,196,110,0.95)' : 'rgba(79,216,255,0.42)',
      );
  }, [geo, globe]);

  // Live data: source towers, attack arcs and sensor rings.
  useEffect(() => {
    const maxSources = Math.max(1, ...data.countries.map((c) => c.sources));
    const maxAttacks = Math.max(1, ...data.arcs.map((a) => a.attacks));
    globe
      .pointsData(data.countries)
      .pointLat('lat')
      .pointLng('lng')
      .pointAltitude((c: object) => logScale((c as Latest['countries'][0]).sources, maxSources, 0.015, 0.34))
      .pointRadius((c: object) => logScale((c as Latest['countries'][0]).sources, maxSources, 0.28, 0.85))
      .pointColor((c: object) => ((c as Latest['countries'][0]).continent === 'Africa' ? '#ff9a3c' : CORAL))
      .pointResolution(16)
      .pointsMerge(false)
      .pointsTransitionDuration(1800)
      .arcsData(data.arcs)
      .arcColor((a: object) => {
        const africa = data.africa.some((c) => c.iso2 === (a as Latest['arcs'][0]).iso2);
        return africa
          ? ['rgba(255,154,60,0.05)', 'rgba(255,154,60,0.95)', AMBER]
          : ['rgba(255,79,106,0.04)', 'rgba(255,79,106,0.9)', AMBER];
      })
      .arcStroke((a: object) => logScale((a as Latest['arcs'][0]).attacks, maxAttacks, 0.12, 0.75))
      .arcAltitudeAutoScale(0.42)
      .arcDashLength(0.32)
      .arcDashGap(0.68)
      .arcDashInitialGap(() => Math.random())
      .arcDashAnimateTime(() => 2200 + Math.random() * 2600)
      .arcsTransitionDuration(0)
      .ringsData([
        { lat: data.viewpoint.lat, lng: data.viewpoint.lng, kind: 'home' },
        ...data.africa.slice(0, 5).map((c) => ({ lat: c.lat, lng: c.lng, kind: 'africa' })),
      ])
      .ringColor((r: object) =>
        (r as { kind: string }).kind === 'home'
          ? (t: number) => `rgba(255,181,71,${Math.max(0, 1 - t)})`
          : (t: number) => `rgba(79,216,255,${Math.max(0, 0.6 - t)})`,
      )
      .ringMaxRadius((r: object) => ((r as { kind: string }).kind === 'home' ? 7 : 2.6))
      .ringPropagationSpeed((r: object) => ((r as { kind: string }).kind === 'home' ? 2.6 : 1.2))
      .ringRepeatPeriod((r: object) => ((r as { kind: string }).kind === 'home' ? 850 : 2200));
  }, [data, globe]);

  return <primitive object={globe} />;
}

/** A wireframe shield over Johannesburg: the sensor that watches the city. */
function SensorDome({ globe, lat, lng }: { globe: ThreeGlobe | null; lat: number; lng: number }) {
  const ref = useRef<THREE.Group>(null);
  const pos = useMemo(() => {
    if (!globe) return null;
    const p = globe.getCoords(lat, lng, 0.02);
    return new THREE.Vector3(p.x, p.y, p.z);
  }, [globe, lat, lng]);
  useEffect(() => {
    if (ref.current && pos) ref.current.lookAt(pos.clone().multiplyScalar(2));
  }, [pos]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const s = 1 + Math.sin(clock.elapsedTime * 2.2) * 0.06;
    ref.current.scale.setScalar(s);
    ref.current.children[0].rotation.z = clock.elapsedTime * 0.35;
  });
  if (!pos) return null;
  return (
    <group ref={ref} position={pos}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <sphereGeometry args={[4.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshBasicMaterial color={AMBER} wireframe transparent opacity={0.32} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <mesh>
        <circleGeometry args={[4.4, 48]} />
        <meshBasicMaterial color={AMBER} transparent opacity={0.12} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/** HTML label pinned to the globe that fades when it turns away from the camera. */
function GlobeLabel({
  globe,
  lat,
  lng,
  alt = 0.04,
  children,
  className,
}: {
  globe: ThreeGlobe | null;
  lat: number;
  lng: number;
  alt?: number;
  children: React.ReactNode;
  className?: string;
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
    const normal = world.clone().normalize();
    const toCam = camera.position.clone().sub(world).normalize();
    const facing = normal.dot(toCam);
    el.current.style.opacity = String(Math.min(1, Math.max(0, (facing - 0.15) * 3)));
  });
  if (!pos) return null;
  return (
    <group ref={groupRef} position={pos}>
      <Html center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={el} className={className}>
          {children}
        </div>
      </Html>
    </group>
  );
}

function Rig({ intro, globe }: { intro: boolean; globe: ThreeGlobe | null }) {
  const { camera } = useThree();
  const controls = useRef<any>(null);
  const done = useRef(false);
  useEffect(() => {
    if (!globe || done.current) return;
    done.current = true;
    const to = globe.getCoords(FOCUS.lat, FOCUS.lng, 2.05);
    const from = globe.getCoords(18, -55, 6.5);
    const target = new THREE.Vector3(to.x, to.y, to.z).multiplyScalar(0.01);
    if (!intro) {
      camera.position.copy(target);
      return;
    }
    camera.position.set(from.x * 0.01, from.y * 0.01, from.z * 0.01);
    const p = { t: 0 };
    const start = camera.position.clone();
    gsap.to(p, {
      t: 1,
      duration: 4.2,
      ease: 'power3.inOut',
      onUpdate: () => {
        // travel along an arc, not a straight line, so it feels like flying in
        const v = start.clone().lerp(target, p.t);
        const r = THREE.MathUtils.lerp(start.length(), target.length(), p.t);
        camera.position.copy(v.normalize().multiplyScalar(r));
        camera.lookAt(0, 0, 0);
      },
    });
  }, [globe, camera, intro]);
  return (
    <OrbitControls
      ref={controls}
      enablePan={false}
      enableDamping
      dampingFactor={0.06}
      rotateSpeed={0.45}
      zoomSpeed={0.6}
      minDistance={1.35}
      maxDistance={6}
    />
  );
}

function Sway({ children }: { children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.rotation.y = Math.sin(clock.elapsedTime * 0.07) * 0.09;
  });
  return <group ref={ref}>{children}</group>;
}

function SkyDome() {
  const tex = useMemo(() => {
    const t = new THREE.TextureLoader().load('/textures/night-sky.png');
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  return (
    <mesh>
      <sphereGeometry args={[60, 48, 48]} />
      <meshBasicMaterial map={tex} side={THREE.BackSide} transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}

export default function GlobeScene({ data, intro = true }: { data: Latest; intro?: boolean }) {
  const [globe, setGlobe] = useState<ThreeGlobe | null>(null);
  const africaTags = data.africa.filter((c) => c.iso2 !== 'ZA').slice(0, 4);
  return (
    <Canvas
      className="scene"
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
      camera={{ fov: 42, near: 0.01, far: 200, position: [0, 0, 4] }}
    >
      <color attach="background" args={['#02040a']} />
      <ambientLight intensity={0.55} color="#6fa8ff" />
      <directionalLight position={[3, 2, 4]} intensity={1.1} color="#cfe6ff" />
      <directionalLight position={[-4, -1, -3]} intensity={0.35} color={CYAN} />
      <SkyDome />
      <Stars radius={50} depth={30} count={3500} factor={2.2} saturation={0} fade speed={0.4} />
      <Sway>
        <group scale={0.01}>
          <Globe data={data} onReady={setGlobe} />
          <SensorDome globe={globe} lat={data.viewpoint.lat} lng={data.viewpoint.lng} />
          <GlobeLabel globe={globe} lat={data.viewpoint.lat} lng={data.viewpoint.lng} alt={0.09} className="tag tag-home">
            <span className="tag-dot" />
            <span>
              <b>THREAT CITY</b>
              <i>Johannesburg sensor</i>
            </span>
          </GlobeLabel>
          {africaTags.map((c) => (
            <GlobeLabel key={c.iso2} globe={globe} lat={c.lat} lng={c.lng} alt={0.05} className="tag tag-africa">
              <span>
                {c.name} <em>{c.sources}</em>
              </span>
            </GlobeLabel>
          ))}
        </group>
      </Sway>
      <Rig intro={intro} globe={globe} />
      <EffectComposer multisampling={4}>
        <Bloom mipmapBlur intensity={1.05} luminanceThreshold={0.32} luminanceSmoothing={0.22} radius={0.78} />
        <ChromaticAberration offset={new THREE.Vector2(0.0005, 0.0005)} radialModulation={false} modulationOffset={0} />
        <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.04} />
        <Vignette eskil={false} offset={0.22} darkness={0.78} />
      </EffectComposer>
    </Canvas>
  );
}
