import React, { useRef, useState, useMemo, useEffect, useImperativeHandle, forwardRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Sky, OrbitControls, PointerLockControls } from '@react-three/drei'
import { motion } from 'framer-motion'

/*
  visionzone - walking simulator (fixed & hardened)
  - fixes for runtime errors (checks for undefined refs, imports THREE explicitly)
  - player is now a forwarded-ref component so the camera can follow the actual mesh
  - robust null checks in useFrame loops to avoid reading properties of undefined
  - clearer CameraFollow that accepts a ref to the target mesh
  - small code style / safety improvements

  requirements: react, three, @react-three/fiber, @react-three/drei, framer-motion
*/

// ----------------------------- helpers -----------------------------
function rand(min, max) {
  return Math.random() * (max - min) + min
}
function lerp(a, b, t) { return a + (b - a) * t }

// ----------------------------- Player Controls (forwardRef) -----------------------------
const Player = forwardRef(function Player({ position = [0, 1.6, 0], speed = 4, setPlayerPos }, ref) {
  const meshRef = useRef(null)
  // expose mesh to parent via forwarded ref
  useImperativeHandle(ref, () => meshRef.current)

  const velocity = useRef([0, 0, 0])
  const keys = useRef({})

  useEffect(() => {
    const onDown = (e) => { if (e && e.key) keys.current[e.key.toLowerCase()] = true }
    const onUp = (e) => { if (e && e.key) keys.current[e.key.toLowerCase()] = false }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    return () => { window.removeEventListener('keydown', onDown); window.removeEventListener('keyup', onUp) }
  }, [])

  useFrame((state, delta) => {
    if (!meshRef.current) return // guard: mesh not mounted yet

    const dirForward = (keys.current['w'] || keys.current['arrowup']) ? -1 : (keys.current['s'] || keys.current['arrowdown']) ? 1 : 0
    const dirSide = (keys.current['a'] || keys.current['arrowleft']) ? -1 : (keys.current['d'] || keys.current['arrowright']) ? 1 : 0

    // camera forward direction on xz-plane
    const cam = state.camera
    const forward = new THREE.Vector3()
    cam.getWorldDirection(forward)
    forward.y = 0
    forward.normalize()

    const up = new THREE.Vector3(0, 1, 0)
    const right = new THREE.Vector3()
    right.crossVectors(up, forward).normalize() // right = up x forward

    const move = new THREE.Vector3()
    move.copy(forward).multiplyScalar(dirForward)
    move.addScaledVector(right, dirSide)
    if (move.length() > 0) move.normalize()

    // smooth velocity
    velocity.current[0] = lerp(velocity.current[0], move.x * speed, 0.12)
    velocity.current[2] = lerp(velocity.current[2], move.z * speed, 0.12)

    // apply movement
    meshRef.current.position.x += velocity.current[0] * delta
    meshRef.current.position.z += velocity.current[2] * delta

    // keep player on y = terrain height + 1.6 (simple procedural subtle waves)
    const terrainY = Math.sin(meshRef.current.position.x * 0.2) * 0.2 + Math.cos(meshRef.current.position.z * 0.15) * 0.2
    meshRef.current.position.y = terrainY + 1.6

    // notify parent of position for UI/debug
    if (typeof setPlayerPos === 'function') {
      setPlayerPos([meshRef.current.position.x, meshRef.current.position.y, meshRef.current.position.z])
    }
  })

  return (
    <mesh ref={meshRef} position={position} castShadow>
      <sphereGeometry args={[0.28, 24, 24]} />
      <meshStandardMaterial color="#e6f3d1" metalness={0.05} roughness={0.9} />
    </mesh>
  )
})

// ----------------------------- NPC walker -----------------------------
function NPC({ center = [0, 0, 0], color = '#ffd080', speed = 0.8, pathRadius = 6, phase = 0 }) {
  const ref = useRef(null)

  useFrame((state) => {
    if (!ref.current) return
    const t = state.clock.getElapsedTime() * speed + phase
    const x = center[0] + Math.cos(t) * pathRadius
    const z = center[2] + Math.sin(t * 0.9) * (pathRadius * 0.6)

    const terrainY = Math.sin(x * 0.2) * 0.18 + Math.cos(z * 0.15) * 0.18
    const prevPos = ref.current.position
    const newPos = new THREE.Vector3(x, terrainY + 0.9, z)

    // set position
    ref.current.position.copy(newPos)

    // compute a simple facing direction to avoid NaN: if movement vector is tiny, keep rotation
    const dir = new THREE.Vector3().subVectors(newPos, prevPos)
    if (dir.lengthSq() > 0.0001) {
      const angle = Math.atan2(dir.x, dir.z)
      ref.current.rotation.y = angle
    }
  })

  return (
    <group ref={ref}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[0.6, 0.9, 0.4]} />
        <meshStandardMaterial color={color} />
      </mesh>
    </group>
  )
}

// ----------------------------- Procedural Trees -----------------------------
function Tree({ pos = [0, 0, 0], scale = 1 }) {
  return (
    <group position={pos} scale={scale}>
      <mesh position={[0, 0.35, 0]} castShadow>
        <cylinderGeometry args={[0.12, 0.12, 0.7, 6]} />
        <meshStandardMaterial color="#6b4f2f" />
      </mesh>
      <mesh position={[0, 0.95, 0]} castShadow>
        <coneGeometry args={[0.7, 1.2, 8]} />
        <meshStandardMaterial color="#3b6b3b" />
      </mesh>
    </group>
  )
}

// ----------------------------- Ground / Environment -----------------------------
function Ground() {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[200, 200, 80, 80]} />
      <meshStandardMaterial color="#274b27" metalness={0.03} roughness={0.95} />
    </mesh>
  )
}

// ----------------------------- Trees field -----------------------------
function Forest({ count = 90 }) {
  const trees = useMemo(() => {
    const arr = []
    for (let i = 0; i < count; i++) {
      const x = rand(-60, 60)
      const z = rand(-60, 60)
      const s = rand(0.7, 1.6)
      if (Math.hypot(x, z) < 6) continue // leave spawn clear
      arr.push({ x, z, s })
    }
    return arr
  }, [count])

  return (
    <group>
      {trees.map((t, i) => (
        <Tree key={i} pos={[t.x, Math.sin(t.x * 0.2) * 0.18 + Math.cos(t.z * 0.15) * 0.18, t.z]} scale={t.s} />
      ))}
    </group>
  )
}

// ----------------------------- Camera Follow (uses target ref) -----------------------------
function CameraFollow({ targetRef, offset = new THREE.Vector3(0, 1.4, 4.5) }) {
  const { camera } = useThree()

  useFrame(() => {
    const target = targetRef && targetRef.current
    if (!target || !target.position) return

    const desired = new THREE.Vector3(
      target.position.x + offset.x,
      target.position.y + offset.y,
      target.position.z + offset.z
    )

    camera.position.lerp(desired, 0.08)
    camera.lookAt(target.position.x, target.position.y + 1.0, target.position.z)
  })

  return null
}

// ----------------------------- main app -----------------------------
export default function WalkingSimulator() {
  const playerRef = useRef(null)
  const [started, setStarted] = useState(false)
  const [playerPos, setPlayerPos] = useState([0, 1.6, 0])

  // create some NPC configs
  const npcs = useMemo(() => [
    { center: [0, 0, 0], color: '#ffd080', speed: 0.9, pathRadius: 8, phase: 0 },
    { center: [0, 0, 0], color: '#a0e1ff', speed: 0.6, pathRadius: 10, phase: 2 },
    { center: [0, 0, 0], color: '#d1ffd1', speed: 0.7, pathRadius: 12, phase: 4 }
  ], [])

  return (
    <div className="min-h-screen w-full bg-gradient-to-b from-[#08120b] via-[#0c2312] to-[#123017] text-white font-sans relative">
      {/* ui overlay */}
      <div className="absolute top-6 left-6 z-40">
        <div className="bg-black/30 backdrop-blur py-2 px-3 rounded-xl shadow-lg flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-green-400/80 flex items-center justify-center font-bold text-green-900">vz</div>
          <div>
            <div className="text-sm font-semibold">visionzone</div>
            <div className="text-xs text-green-200">walking simulation</div>
          </div>
        </div>
      </div>

      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="absolute right-6 top-6 z-40 text-right">
        <div className="bg-black/30 backdrop-blur px-4 py-2 rounded-xl shadow-lg">
          <div className="text-xs text-green-200">position:</div>
          <div className="text-sm font-mono">{playerPos.map(n => n.toFixed(2)).join(' , ')}</div>
        </div>
      </motion.div>

      {!started && (
        <div className="absolute inset-0 z-40 flex items-center justify-center">
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.6 }} className="bg-white/5 p-8 rounded-2xl shadow-2xl text-center max-w-md backdrop-blur">
            <h1 className="text-3xl font-extrabold mb-2 text-green-200">welcome to visionzone</h1>
            <p className="mb-6 text-green-100">a cozy walking simulator — use <span className="font-mono">w/a/s/d</span> or arrow keys to move. click "start" to lock pointer and go.</p>
            <div className="flex gap-3 justify-center">
              <button onClick={() => setStarted(true)} className="px-6 py-2 rounded-full bg-green-400 text-green-900 font-semibold shadow hover:brightness-105">start</button>
              <a href="#" onClick={(e) => e.preventDefault()} className="px-4 py-2 rounded-full border border-green-600 text-sm">settings</a>
            </div>
          </motion.div>
        </div>
      )}

      <Canvas shadows camera={{ fov: 60, position: [0, 3.5, 7] }}>
        <fog attach="fog" args={["#0b1a10", 8, 60]} />
        <ambientLight intensity={0.45} />
        <directionalLight castShadow position={[10, 15, 10]} intensity={1} shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
        <Sky sunPosition={[2, 4, 2]} />

        <group>
          <Ground />
          <Forest />

          {/* random small rocks/grass as low poly boxes for charm */}
          {Array.from({ length: 40 }).map((_, i) => {
            const x = rand(-40, 40)
            const z = rand(-40, 40)
            const y = Math.sin(x * 0.2) * 0.18 + Math.cos(z * 0.15) * 0.18
            return (
              <mesh key={i} position={[x, y + 0.12, z]} rotation={[0, rand(0, Math.PI), 0]}>
                <boxGeometry args={[rand(0.15, 0.6), rand(0.08, 0.22), rand(0.08, 0.5)]} />
                <meshStandardMaterial color="#2b4a2b" />
              </mesh>
            )
          })}

          {/* player & npc */}
          <Player ref={playerRef} setPlayerPos={setPlayerPos} />
          {npcs.map((n, i) => (
            <NPC key={i} center={n.center} color={n.color} speed={n.speed} pathRadius={n.pathRadius} phase={n.phase} />
          ))}

        </group>

        {/* simple orbit so user can look around when not locked */}
        <OrbitControls enablePan={false} enableZoom={false} maxPolarAngle={Math.PI / 2.2} />

        {/* pointer lock only when started */}
        {started && <PointerLockControls />}

        {/* camera follows actual player mesh via forwarded ref */}
        <CameraFollow targetRef={playerRef} />

      </Canvas>

      <footer className="absolute bottom-6 left-1/2 transform -translate-x-1/2 z-40 bg-black/30 backdrop-blur px-4 py-2 rounded-full text-sm text-green-200 shadow-lg">visit the calm, interact with npcs — feel the vibe ✦</footer>
    </div>
  )
}
