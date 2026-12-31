import React, { useEffect, useRef, useState } from 'react'
import { Button, Badge } from './Primitives.jsx'

// Native interactive 2D / 3D-orbit Knowledge Graph Canvas styled to match Warm Atelier / Deep Ocean Lantern
export function KnowledgeGraphCanvas({ nodes = [], edges = [], onSelectNode }) {
  const canvasRef = useRef(null)
  const [mode3d, setMode3d] = useState(false)
  const [hovered, setHovered] = useState(null)
  const stateRef = useRef({
    layout: [],
    zoom: 1,
    panX: 0,
    panY: 0,
    rotY: 0.4,
    rotX: 0.25,
    dragging: false,
    lastX: 0,
    lastY: 0,
  })

  // Initialize deterministic layout when nodes change
  useEffect(() => {
    const arr = Array.isArray(nodes) ? nodes : []
    const count = arr.length || 1
    const golden = Math.PI * (3 - Math.sqrt(5))
    const layout = arr.map((n, i) => {
      const y = 1 - (i / Math.max(1, count - 1)) * 2
      const r = Math.sqrt(Math.max(0, 1 - y * y))
      const theta = golden * i
      return {
        node: n,
        id: n.id || n.name || String(i),
        label: n.name || n.label || n.id || `#${i}`,
        type: n.entityType || n.type || 'entity',
        weight: Number(n.mentionCount || n.weight || 1),
        x: Math.cos(theta) * r * 170,
        y: y * 130,
        z: Math.sin(theta) * r * 170,
      }
    })
    stateRef.current.layout = layout
  }, [nodes])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    let rafId = 0

    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(300, Math.floor(rect.width))
      const h = Math.max(260, Math.floor(rect.height))
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr
        canvas.height = h * dpr
      }
      ctx.save()
      ctx.scale(dpr, dpr)

      const cs = window.getComputedStyle(canvas)
      const bg = cs.getPropertyValue('--df-surface-muted').trim() || '#F2ECE2'
      const textCol = cs.getPropertyValue('--df-text').trim() || '#1F1B18'
      const mutedCol = cs.getPropertyValue('--df-text-subtle').trim() || '#8A7F74'
      const primaryCol = cs.getPropertyValue('--df-primary').trim() || '#C25E28'
      const tealCol = cs.getPropertyValue('--df-teal').trim() || '#0F766E'
      const borderCol = cs.getPropertyValue('--df-border-strong').trim() || '#D4C7B4'

      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)

      const st = stateRef.current
      if (mode3d && !st.dragging) {
        st.rotY += 0.003
      }
      const cosY = Math.cos(st.rotY)
      const sinY = Math.sin(st.rotY)
      const cosX = Math.cos(st.rotX)
      const sinX = Math.sin(st.rotX)

      const projected = new Map()
      const projList = st.layout.map(pt => {
        let px = pt.x
        let py = pt.y
        let pz = pt.z
        if (mode3d) {
          const x1 = px * cosY - pz * sinY
          const z1 = px * sinY + pz * cosY
          const y2 = py * cosX - z1 * sinX
          const z2 = py * sinX + z1 * cosX
          const persp = 440 / (440 + z2)
          px = x1 * persp
          py = y2 * persp
          pz = z2
        } else {
          pz = 0
        }
        const sx = w / 2 + st.panX + px * st.zoom
        const sy = h / 2 + st.panY + py * st.zoom
        const radius = Math.max(5, Math.min(14, 5 + Math.log2(pt.weight + 1) * 2.4)) * (mode3d ? Math.max(0.65, 440 / (440 + pz)) : 1)
        const item = { ...pt, sx, sy, pz, radius }
        projected.set(pt.id, item)
        return item
      })

      // Draw edges
      ctx.lineWidth = 1.1
      ctx.strokeStyle = borderCol
      for (const e of (edges || [])) {
        const src = projected.get(e.sourceId || e.source || e.from)
        const dst = projected.get(e.targetId || e.target || e.to)
        if (!src || !dst) continue
        ctx.globalAlpha = 0.55
        ctx.beginPath()
        ctx.moveTo(src.sx, src.sy)
        ctx.lineTo(dst.sx, dst.sy)
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      // Draw nodes back-to-front
      projList.sort((a, b) => b.pz - a.pz)
      for (const p of projList) {
        const isPerson = /person|user|owner/i.test(p.type)
        ctx.beginPath()
        ctx.arc(p.sx, p.sy, p.radius, 0, Math.PI * 2)
        ctx.fillStyle = isPerson ? primaryCol : tealCol
        ctx.fill()
        ctx.strokeStyle = bg
        ctx.lineWidth = 1.6
        ctx.stroke()

        ctx.font = '500 11px Inter, "PingFang SC", sans-serif'
        ctx.fillStyle = textCol
        ctx.textAlign = 'center'
        ctx.fillText(String(p.label).slice(0, 14), p.sx, p.sy + p.radius + 12)
      }

      if (projList.length === 0) {
        ctx.fillStyle = mutedCol
        ctx.font = '13px Inter, "PingFang SC", sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText('暂无实体关系节点，对话总结后会自动生长图谱', w / 2, h / 2)
      }

      ctx.restore()
      st.projected = projList
      rafId = requestAnimationFrame(draw)
    }

    rafId = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(rafId)
  }, [edges, mode3d, nodes])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = e => {
      e.preventDefault()
      const next = stateRef.current.zoom * (e.deltaY > 0 ? 0.92 : 1.08)
      stateRef.current.zoom = Math.max(0.4, Math.min(3, next))
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])

  const findHit = (clientX, clientY) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const list = stateRef.current.projected || []
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i]
      const dx = x - p.sx
      const dy = y - p.sy
      if (dx * dx + dy * dy <= (p.radius + 6) * (p.radius + 6)) return p
    }
    return null
  }

  return (
    <div className="df-list" style={{ gap: 8 }}>
      <div className="df-row-between">
        <div className="df-row" style={{ gap: 8 }}>
          <Badge tone="primary">节点 {nodes.length}</Badge>
          <Badge tone="teal">关系边 {edges.length}</Badge>
          {hovered && <Badge>{hovered.label} ({hovered.type})</Badge>}
        </div>
        <div className="df-row" style={{ gap: 6 }}>
          <Button size="sm" variant={!mode3d ? 'primary' : 'default'} onClick={() => setMode3d(false)}>2D 平面</Button>
          <Button size="sm" variant={mode3d ? 'primary' : 'default'} onClick={() => setMode3d(true)}>3D 球面</Button>
          <Button size="sm" onClick={() => { stateRef.current.zoom = 1; stateRef.current.panX = 0; stateRef.current.panY = 0 }}>重置视角</Button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: 320,
          borderRadius: 12,
          border: '1px solid var(--df-border)',
          cursor: 'grab',
          display: 'block',
        }}
        onMouseDown={e => {
          stateRef.current.dragging = true
          stateRef.current.lastX = e.clientX
          stateRef.current.lastY = e.clientY
        }}
        onMouseMove={e => {
          const st = stateRef.current
          if (st.dragging) {
            const dx = e.clientX - st.lastX
            const dy = e.clientY - st.lastY
            st.lastX = e.clientX
            st.lastY = e.clientY
            if (mode3d) {
              st.rotY += dx * 0.008
              st.rotX += dy * 0.008
            } else {
              st.panX += dx
              st.panY += dy
            }
          } else {
            const hit = findHit(e.clientX, e.clientY)
            setHovered(hit ? { label: hit.label, type: hit.type } : null)
          }
        }}
        onMouseUp={e => {
          stateRef.current.dragging = false
          const hit = findHit(e.clientX, e.clientY)
          if (hit && typeof onSelectNode === 'function') onSelectNode(hit.node)
        }}
        onMouseLeave={() => { stateRef.current.dragging = false; setHovered(null) }}
      />
    </div>
  )
}
