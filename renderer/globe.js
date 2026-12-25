// Canvas orthographic globe — direct port of upstream Globe.qml (TV Atlas, MIT).
(function () {
  'use strict'

  const M = window.TVModel
  const RAD = Math.PI / 180

  function hexToRgb(hex) {
    const value = String(hex || '').trim().replace('#', '')
    const full = value.length === 3
      ? value.split('').map(c => c + c).join('')
      : value.padEnd(6, '0').slice(0, 6)
    return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0]
  }
  function rgba(color, alpha) {
    return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`
  }
  function scaleColor(color, factor) {
    return color.map(v => Math.max(0, Math.min(255, Math.round(v * factor))))
  }

  class TVGlobe {
    constructor(canvas) {
      this.canvas = canvas
      this.ctx = canvas.getContext('2d')
      this.callbacks = {}

      this.countries = []
      this.worldCountries = []
      this.preparedDetailed = []
      this.preparedWorld = []
      this.preparedCountries = []
      this.preparedGrid = this.prepareGridGeometry()
      this.detailActive = true

      this.stations = []
      this.preparedStations = []
      this.selectedStation = null
      this.highlightedStation = null
      this.activeCountryCode = ''

      this.centreLatitude = 18
      this.centreLongitude = -20
      this.globeScale = 1
      this.minimumScale = 0.72
      this.maximumScale = 24
      this.detailScaleEnter = 1.8
      this.detailScaleExit = 1.6
      this.longitudeSensitivity = 0.22
      this.latitudeSensitivity = 0.18

      this.kineticLaunchSpeed = 120
      this.kineticMaximumSpeed = 2400
      this.kineticDeceleration = 1800
      this.kineticMaximumFrameTime = 0.1

      this.stationHitRadius = 12

      this.palette = {
        background: hexToRgb('#090a0c'),
        sphere: hexToRgb('#11151a'),
        land: hexToRgb('#283039'),
        grid: hexToRgb('#7d8791'),
        outline: hexToRgb('#9099a3'),
        signal: hexToRgb('#d9dee3'),
        accent: hexToRgb('#7c7ca8'),
        text: hexToRgb('#e4e6ea')
      }

      this.hoveredStation = null
      this.hoverX = 0
      this.hoverY = 0
      this.highlightX = 0
      this.highlightY = 0
      this.kineticRunning = false
      this.kineticVelocityX = 0
      this.kineticVelocityY = 0
      this.kineticLastTime = 0
      this.suppressNextTap = false
      this.drag = null
      this.pressed = false
      this.zoomAnim = null

      this.width = 0
      this.height = 0
      this.dpr = window.devicePixelRatio || 1
      this.sphereCanvas = document.createElement('canvas')
      this.sphereDirty = true
      this.needsPaint = true
      this.rafId = 0

      this.bindEvents()
      this.observer = new ResizeObserver(() => this.resize())
      this.observer.observe(canvas.parentElement)
      this.resize()
    }

    on(name, callback) { this.callbacks[name] = callback }

    emit(name, ...args) { if (this.callbacks[name]) this.callbacks[name](...args) }

    get radius() {
      return Math.min(this.width, this.height) * 0.44 * this.globeScale
    }

    get selectedStationUuid() {
      return this.selectedStation ? String(this.selectedStation.uuid || '') : ''
    }

    // ----- geometry preparation -------------------------------------------------
    prepareCoordinates(coordinates, latitudeFirst) {
      const output = []
      if (!Array.isArray(coordinates)) return output
      for (let i = 0; i < coordinates.length; i++) {
        const latitude = Number(coordinates[i][latitudeFirst ? 0 : 1]) * RAD
        const longitude = Number(coordinates[i][latitudeFirst ? 1 : 0]) * RAD
        if (!isFinite(latitude) || !isFinite(longitude)) continue
        const cosLatitude = Math.cos(latitude)
        output.push(
          cosLatitude * Math.cos(longitude),
          cosLatitude * Math.sin(longitude),
          Math.sin(latitude))
      }
      return output
    }

    prepareCountryGeometry(source) {
      const output = []
      const rows = Array.isArray(source) ? source : []
      for (let i = 0; i < rows.length; i++) {
        const feature = rows[i]
        if (!feature || !feature.geometry) continue
        const geometry = feature.geometry
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
        if (!Array.isArray(polygons)) continue
        const rings = []
        for (let p = 0; p < polygons.length; p++) {
          const ring = polygons[p] && polygons[p][0]
          const prepared = this.prepareCoordinates(ring, false)
          if (prepared.length >= 9) {
            rings.push({
              world: prepared,
              projected: new Array(prepared.length),
              bounds: M.ringBounds(prepared)
            })
          }
        }
        if (rings.length === 0) continue
        output.push({
          code: String(feature.properties && feature.properties.code || '').toUpperCase(),
          rings
        })
      }
      return output
    }

    prepareGridGeometry() {
      const output = []
      for (let latitude = -60; latitude <= 60; latitude += 30) {
        const parallel = []
        for (let longitude = -180; longitude <= 180; longitude += 3) parallel.push([latitude, longitude])
        output.push(this.prepareCoordinates(parallel, true))
      }
      for (let meridian = -150; meridian <= 180; meridian += 30) {
        const line = []
        for (let lat = -90; lat <= 90; lat += 3) line.push([lat, meridian])
        output.push(this.prepareCoordinates(line, true))
      }
      return output
    }

    prepareStationGeometry() {
      const output = []
      for (const station of this.stations) {
        if (!station || station.latitude === null || station.longitude === null ||
            station.latitude === undefined || station.longitude === undefined) continue
        const latitude = Number(station.latitude) * RAD
        const longitude = Number(station.longitude) * RAD
        if (!isFinite(latitude) || !isFinite(longitude)) continue
        const cosLatitude = Math.cos(latitude)
        output.push({
          station,
          worldX: cosLatitude * Math.cos(longitude),
          worldY: cosLatitude * Math.sin(longitude),
          worldZ: Math.sin(latitude),
          visible: false,
          screenX: 0,
          screenY: 0,
          depth: -1
        })
      }
      return output
    }

    // ----- public state setters -------------------------------------------------
    setPalette(palette) {
      for (const key of Object.keys(palette)) {
        if (hexToRgb) this.palette[key] = hexToRgb(palette[key])
      }
      this.sphereDirty = true
      this.requestPaint()
    }

    setCountries(detailed, world) {
      this.countries = Array.isArray(detailed) ? detailed : []
      this.worldCountries = Array.isArray(world) ? world : []
      this.preparedDetailed = this.prepareCountryGeometry(this.countries)
      this.preparedWorld = this.prepareCountryGeometry(this.worldCountries)
      this.refreshCountryDetail()
      this.requestPaint()
      if (this.activeCountryCode) this.focusCountry(this.activeCountryCode)
    }

    setStations(stations) {
      this.stations = Array.isArray(stations) ? stations : []
      this.preparedStations = this.prepareStationGeometry()
      this.refreshLandingHighlight()
      this.requestPaint()
    }

    setSelectedStation(station) {
      const nextUuid = station ? String(station.uuid || '') : ''
      if (nextUuid === this.selectedStationUuid) {
        this.selectedStation = station || null
        return
      }
      this.selectedStation = station || null
      this.clearLandingHighlight()
      this.requestPaint()
    }

    setActiveCountry(code) {
      const next = String(code || '').toUpperCase()
      if (next === this.activeCountryCode) return
      this.activeCountryCode = next
      this.requestPaint()
    }

    // ----- landing highlight ----------------------------------------------------
    clearLandingHighlight() {
      if (!this.highlightedStation) return
      this.highlightedStation = null
      this.highlightX = 0
      this.highlightY = 0
      this.emit('visual')
    }

    stationByUuid(uuid) {
      const wanted = String(uuid || '')
      for (const station of this.stations) {
        if (String(station && station.uuid || '') === wanted) return station
      }
      return null
    }

    refreshLandingHighlight() {
      if (!this.highlightedStation) return
      const replacement = this.stationByUuid(this.highlightedStation.uuid)
      if (!replacement) {
        this.highlightedStation = null
        return
      }
      this.highlightedStation = replacement
      this.updateHighlightPosition()
    }

    updateHighlightPosition() {
      if (!this.highlightedStation) return
      const position = M.stationPosition(
        this.highlightedStation, this.width, this.height, this.globeScale,
        this.centreLatitude, this.centreLongitude)
      if (!position) {
        this.highlightedStation = null
        return
      }
      this.highlightX = position.x
      this.highlightY = position.y
    }

    // ----- rotation and zoom ----------------------------------------------------
    stopKineticRotation(clearLanding) {
      this.kineticRunning = false
      this.kineticVelocityX = 0
      this.kineticVelocityY = 0
      if (clearLanding === true) this.clearLandingHighlight()
    }

    clearMotion() { // clear landing even when it is already null
      this.highlightedStation = null
      this.highlightX = 0
      this.highlightY = 0
      this.emit('visual')
    }

    startKineticRotation(velocityX, velocityY) {
      const launch = M.kineticLaunchVelocity(
        velocityX, velocityY, this.kineticLaunchSpeed, this.kineticMaximumSpeed)
      if (!launch.active) return false
      this.clearLandingHighlight()
      this.hoveredStation = null
      this.kineticVelocityX = launch.x
      this.kineticVelocityY = launch.y
      this.kineticRunning = true
      this.kineticLastTime = performance.now()
      this.scheduleFrame()
      return true
    }

    finishKineticRotation() {
      this.kineticRunning = false
      this.kineticVelocityX = 0
      this.kineticVelocityY = 0
      this.hoveredStation = null
      const excludedUuid = this.selectedStation ? this.selectedStation.uuid : ''
      this.highlightedStation = M.nearestVisibleStation(
        this.stations, this.centreLatitude, this.centreLongitude, excludedUuid,
        this.width, this.height, this.globeScale)
      this.updateHighlightPosition()
      this.emit('visual')
      this.requestPaint()
    }

    rotateByPointerDelta(deltaX, deltaY) {
      this.centreLongitude = M.wrapLongitude(
        this.centreLongitude - deltaX * this.longitudeSensitivity / this.globeScale)
      this.centreLatitude = M.clamp(
        this.centreLatitude + deltaY * this.latitudeSensitivity / this.globeScale, -78, 78)
      this.updateHighlightPosition()
      this.requestPaint()
    }

    stopZoomAnimation() {
      this.zoomAnim = null
    }

    zoomBy(factor) {
      this.emit('interaction')
      this.stopKineticRotation(true)
      this.clearMotion()
      this.stopZoomAnimation()
      this.suppressNextTap = false
      this.hoveredStation = null
      const currentTarget = this.zoomAnim ? this.zoomAnim.to : this.globeScale
      const targetScale = M.clamp(currentTarget * factor, this.minimumScale, this.maximumScale)
      if (Math.abs(targetScale - this.globeScale) < 0.001) return
      const from = this.globeScale
      this.zoomAnim = { from, to: targetScale, startedAt: performance.now(), duration: 180 }
      this.scheduleFrame()
    }

    zoomIn(factor) { this.zoomBy(factor || 1.5) }
    zoomOut(factor) { this.zoomBy(1 / (factor || 1.5)) }

    canZoomIn() {
      return (this.zoomAnim ? this.zoomAnim.to : this.globeScale) < this.maximumScale - 0.001
    }

    canZoomOut() {
      return (this.zoomAnim ? this.zoomAnim.to : this.globeScale) > this.minimumScale + 0.001
    }

    focusCoordinate(latitude, longitude) {
      const nextLatitude = Number(latitude)
      const nextLongitude = Number(longitude)
      if (!isFinite(nextLatitude) || !isFinite(nextLongitude)) return
      this.stopKineticRotation(true)
      this.stopZoomAnimation()
      this.centreLatitude = M.clamp(nextLatitude, -78, 78)
      this.centreLongitude = M.wrapLongitude(nextLongitude)
      this.requestPaint()
    }

    focusCountry(code) {
      const coordinate = M.countryCentre(this.countries, code)
      if (coordinate) this.focusCoordinate(coordinate.latitude, coordinate.longitude)
    }

    refreshCountryDetail() {
      const hasWorld = Array.isArray(this.worldCountries) && this.worldCountries.length > 0
      this.detailActive = !hasWorld ||
        M.nextCountryDetail(this.detailActive, this.globeScale, this.detailScaleEnter, this.detailScaleExit)
      const next = this.detailActive ? this.preparedDetailed : this.preparedWorld
      if (next !== this.preparedCountries) this.preparedCountries = next
    }

    get hitCountries() {
      return this.detailActive ? this.countries : this.worldCountries
    }

    // ----- painting ------------------------------------------------------------
    resize() {
      const parent = this.canvas.parentElement
      if (!parent) return
      const rect = parent.getBoundingClientRect()
      const width = Math.max(1, Math.floor(rect.width))
      const height = Math.max(1, Math.floor(rect.height))
      this.dpr = window.devicePixelRatio || 1
      if (width === this.width && height === this.height &&
          this.canvas.width === Math.round(width * this.dpr)) return
      this.width = width
      this.height = height
      this.canvas.width = Math.round(width * this.dpr)
      this.canvas.height = Math.round(height * this.dpr)
      this.canvas.style.width = width + 'px'
      this.canvas.style.height = height + 'px'
      this.sphereCanvas.width = this.canvas.width
      this.sphereCanvas.height = this.canvas.height
      this.sphereDirty = true
      this.updateHighlightPosition()
      this.requestPaint()
    }

    paintSphere() {
      const canvas = this.sphereCanvas
      const ctx = canvas.getContext('2d')
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
      ctx.clearRect(0, 0, this.width, this.height)
      const globeRadius = this.radius
      if (!isFinite(globeRadius) || globeRadius <= 0) return
      const centreX = this.width / 2
      const centreY = this.height / 2
      const sphere = this.palette.sphere
      const gradient = ctx.createRadialGradient(
        centreX - globeRadius * 0.28, centreY - globeRadius * 0.32, globeRadius * 0.04,
        centreX, centreY, globeRadius)
      gradient.addColorStop(0, rgba(scaleColor(sphere, 1.7), 1))
      gradient.addColorStop(0.62, rgba(sphere, 1))
      gradient.addColorStop(1, rgba(scaleColor(sphere, 1 / 1.8), 1))
      ctx.beginPath()
      ctx.arc(centreX, centreY, globeRadius, 0, Math.PI * 2)
      ctx.fillStyle = gradient
      ctx.fill()
      this.sphereDirty = false
    }

    paintCurve(ctx, coordinates, centreX, centreY, globeRadius,
               sinLatitude, cosLatitude, sinLongitude, cosLongitude) {
      let drawing = false
      ctx.beginPath()
      for (let i = 0; i < coordinates.length; i += 3) {
        const horizontal = coordinates[i] * cosLongitude + coordinates[i + 1] * sinLongitude
        const xProjection = coordinates[i + 1] * cosLongitude - coordinates[i] * sinLongitude
        const yProjection = cosLatitude * coordinates[i + 2] - sinLatitude * horizontal
        const depth = sinLatitude * coordinates[i + 2] + cosLatitude * horizontal
        if (depth < 0) { drawing = false; continue }
        const x = centreX + xProjection * globeRadius
        const y = centreY - yProjection * globeRadius
        if (!drawing) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
        drawing = true
      }
      ctx.stroke()
    }

    paintGrid(ctx, centreX, centreY, globeRadius) {
      ctx.strokeStyle = rgba(this.palette.grid, 0.18)
      ctx.lineWidth = Math.min(1.5, Math.max(0.7, globeRadius / 500))
      const latitude = this.centreLatitude * RAD
      const longitude = this.centreLongitude * RAD
      const sinLatitude = Math.sin(latitude)
      const cosLatitude = Math.cos(latitude)
      const sinLongitude = Math.sin(longitude)
      const cosLongitude = Math.cos(longitude)
      for (let i = 0; i < this.preparedGrid.length; i++) {
        this.paintCurve(ctx, this.preparedGrid[i], centreX, centreY, globeRadius,
          sinLatitude, cosLatitude, sinLongitude, cosLongitude)
      }
    }

    paintCountries(ctx, centreX, centreY, globeRadius) {
      const rows = this.preparedCountries
      const latitude = this.centreLatitude * RAD
      const longitude = this.centreLongitude * RAD
      const sinLatitude = Math.sin(latitude)
      const cosLatitude = Math.cos(latitude)
      const sinLongitude = Math.sin(longitude)
      const cosLongitude = Math.cos(longitude)
      const activeCode = this.activeCountryCode.toUpperCase()
      // Once the detailed map takes over (zoom > detailScaleEnter), thicken
      // country borders progressively so borders stay crisp when zoomed in,
      // without adding extra geometry or slowing the world-view globe.
      const detailZoom = this.detailActive ? Math.max(0, this.globeScale - this.detailScaleEnter) : 0
      const borderWidth = Math.min(1.25, 0.7 + detailZoom * 0.10)
      const borderAlpha = Math.min(0.55, 0.34 + detailZoom * 0.025)
      const activeBorderWidth = Math.min(2.0, 1.5 + detailZoom * 0.08)
      const landFill = rgba(this.palette.land, 0.9)
      const landStroke = rgba(this.palette.outline, borderAlpha)
      const activeFill = rgba(this.palette.accent, 0.38)
      const activeStroke = rgba(this.palette.accent, 0.95)
      const canvasWidth = this.width
      const canvasHeight = this.height
      ctx.fillStyle = landFill
      ctx.strokeStyle = landStroke
      ctx.lineWidth = borderWidth
      ctx.lineJoin = 'round'

      for (let i = 0; i < rows.length; i++) {
        const country = rows[i]
        const active = country.code === activeCode
        if (active) {
          ctx.save()
          ctx.beginPath()
          ctx.arc(centreX, centreY, globeRadius - 0.5, 0, Math.PI * 2)
          ctx.clip()
          ctx.fillStyle = activeFill
          ctx.strokeStyle = activeStroke
          ctx.lineWidth = activeBorderWidth
        }

        for (let ringIndex = 0; ringIndex < country.rings.length; ringIndex++) {
          const geometry = country.rings[ringIndex]
          if (M.ringIsCulled(geometry.bounds, sinLatitude, cosLatitude,
                sinLongitude, cosLongitude, centreX, centreY, globeRadius,
                canvasWidth, canvasHeight)) continue
          const ring = geometry.world
          const projected = geometry.projected
          const points = Math.floor(ring.length / 3)
          let hiddenIndex = -1
          for (let pointIndex = 0; pointIndex < points; pointIndex++) {
            const offset = pointIndex * 3
            const horizontal = ring[offset] * cosLongitude + ring[offset + 1] * sinLongitude
            projected[offset] = ring[offset + 1] * cosLongitude - ring[offset] * sinLongitude
            projected[offset + 1] = cosLatitude * ring[offset + 2] - sinLatitude * horizontal
            projected[offset + 2] = sinLatitude * ring[offset + 2] + cosLatitude * horizontal
            if (projected[offset + 2] < 0 && hiddenIndex < 0) hiddenIndex = pointIndex
          }

          if (hiddenIndex < 0) {
            ctx.beginPath()
            for (let visibleIndex = 0; visibleIndex < points; visibleIndex++) {
              const offset = visibleIndex * 3
              const screenX = centreX + projected[offset] * globeRadius
              const screenY = centreY - projected[offset + 1] * globeRadius
              if (visibleIndex === 0) ctx.moveTo(screenX, screenY)
              else ctx.lineTo(screenX, screenY)
            }
            ctx.closePath()
            ctx.fill()
            ctx.stroke()
            continue
          }

          let previousOffset = hiddenIndex * 3
          let previousX = projected[previousOffset]
          let previousY = projected[previousOffset + 1]
          let previousDepth = projected[previousOffset + 2]
          let drawing = false
          let startAngle = 0

          for (let step = 1; step <= points; step++) {
            const currentIndex = (hiddenIndex + step) % points
            const currentOffset = currentIndex * 3
            const currentX = projected[currentOffset]
            const currentY = projected[currentOffset + 1]
            const currentDepth = projected[currentOffset + 2]
            const previousVisible = previousDepth >= 0
            const currentVisible = currentDepth >= 0

            if (!previousVisible && currentVisible) {
              const ratio = previousDepth / (previousDepth - currentDepth)
              let enteringX = previousX + (currentX - previousX) * ratio
              let enteringY = previousY + (currentY - previousY) * ratio
              const enteringLength = Math.sqrt(enteringX * enteringX + enteringY * enteringY) || 1
              enteringX /= enteringLength
              enteringY /= enteringLength
              startAngle = Math.atan2(-enteringY, enteringX)
              ctx.beginPath()
              ctx.moveTo(centreX + enteringX * globeRadius, centreY - enteringY * globeRadius)
              ctx.lineTo(centreX + currentX * globeRadius, centreY - currentY * globeRadius)
              drawing = true
            } else if (previousVisible && currentVisible && drawing) {
              ctx.lineTo(centreX + currentX * globeRadius, centreY - currentY * globeRadius)
            } else if (previousVisible && !currentVisible && drawing) {
              const ratio = previousDepth / (previousDepth - currentDepth)
              let leavingX = previousX + (currentX - previousX) * ratio
              let leavingY = previousY + (currentY - previousY) * ratio
              const leavingLength = Math.sqrt(leavingX * leavingX + leavingY * leavingY) || 1
              leavingX /= leavingLength
              leavingY /= leavingLength
              const endAngle = Math.atan2(-leavingY, leavingX)
              const clockwiseArc = (startAngle - endAngle + Math.PI * 2) % (Math.PI * 2)
              ctx.lineTo(centreX + leavingX * globeRadius, centreY - leavingY * globeRadius)
              ctx.stroke()
              ctx.arc(centreX, centreY, globeRadius, endAngle, startAngle, clockwiseArc > Math.PI)
              ctx.closePath()
              ctx.fill()
              drawing = false
            }

            previousX = currentX
            previousY = currentY
            previousDepth = currentDepth
          }
        }
        if (active) ctx.restore()
      }
    }

    paintSignals(ctx, centreX, centreY, globeRadius) {
      const rows = this.preparedStations
      const latitude = this.centreLatitude * RAD
      const longitude = this.centreLongitude * RAD
      const sinLatitude = Math.sin(latitude)
      const cosLatitude = Math.cos(latitude)
      const sinLongitude = Math.sin(longitude)
      const cosLongitude = Math.cos(longitude)
      const canvasWidth = this.width
      const canvasHeight = this.height
      const hitRadius = this.stationHitRadius
      const selection = this.selectedStation
      const highlight = this.highlightedStation
      const markerColor = rgba(this.palette.signal, 1)
      const activeColor = rgba(this.palette.accent, 1)
      const selectedOutline = rgba(this.palette.accent, 0.72)
      const highlightedOutline = rgba(this.palette.accent, 0.92)

      ctx.save()
      ctx.beginPath()
      ctx.arc(centreX, centreY, globeRadius - 0.5, 0, Math.PI * 2)
      ctx.clip()
      ctx.fillStyle = markerColor
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        const horizontal = row.worldX * cosLongitude + row.worldY * sinLongitude
        const xProjection = row.worldY * cosLongitude - row.worldX * sinLongitude
        const yProjection = cosLatitude * row.worldZ - sinLatitude * horizontal
        const depth = sinLatitude * row.worldZ + cosLatitude * horizontal
        if (depth < 0) { row.visible = false; continue }
        row.screenX = centreX + xProjection * globeRadius
        row.screenY = centreY - yProjection * globeRadius
        row.depth = depth
        row.visible = row.screenX >= -hitRadius && row.screenX <= canvasWidth + hitRadius &&
          row.screenY >= -hitRadius && row.screenY <= canvasHeight + hitRadius
        if (!row.visible) continue

        const selected = selection && row.station.uuid === selection.uuid
        const highlighted = highlight && row.station.uuid === highlight.uuid && !selected
        const markerRadius = selected ? 4.2 : (highlighted ? 3.7 : 1.7 + depth * 1.25)
        ctx.beginPath()
        ctx.arc(row.screenX, row.screenY, markerRadius, 0, Math.PI * 2)
        if (selected || highlighted) ctx.fillStyle = activeColor
        ctx.globalAlpha = selected || highlighted ? 1 : 0.42 + depth * 0.48
        ctx.fill()

        if (selected || highlighted) {
          ctx.globalAlpha = 1
          ctx.beginPath()
          ctx.arc(row.screenX, row.screenY, selected ? 8.5 : 7.5, 0, Math.PI * 2)
          ctx.strokeStyle = selected ? selectedOutline : highlightedOutline
          ctx.lineWidth = selected ? 1.2 : 1.4
          ctx.stroke()
          ctx.fillStyle = markerColor
        }
      }
      ctx.globalAlpha = 1
      ctx.restore()
    }

    paint() {
      const ctx = this.ctx
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
      ctx.clearRect(0, 0, this.width, this.height)
      const centreX = this.width / 2
      const centreY = this.height / 2
      const globeRadius = this.radius
      if (!isFinite(globeRadius) || globeRadius <= 0) return
      if (this.sphereDirty) this.paintSphere()
      ctx.drawImage(this.sphereCanvas, 0, 0, this.width, this.height)
      this.paintGrid(ctx, centreX, centreY, globeRadius)
      this.paintCountries(ctx, centreX, centreY, globeRadius)
      this.paintSignals(ctx, centreX, centreY, globeRadius)
      ctx.beginPath()
      ctx.arc(centreX, centreY, globeRadius, 0, Math.PI * 2)
      ctx.strokeStyle = rgba(this.palette.outline, 0.52)
      ctx.lineWidth = 1.1
      ctx.stroke()
    }

    requestPaint() {
      this.needsPaint = true
      this.scheduleFrame()
    }

    scheduleFrame() {
      if (this.rafId) return
      this.rafId = requestAnimationFrame(now => this.frame(now))
    }

    frame(now) {
      this.rafId = 0
      let continueAnimation = false

      if (this.zoomAnim) {
        const t = Math.min(1, (now - this.zoomAnim.startedAt) / this.zoomAnim.duration)
        const eased = 1 - Math.pow(1 - t, 3)
        this.globeScale = this.zoomAnim.from + (this.zoomAnim.to - this.zoomAnim.from) * eased
        this.refreshCountryDetail()
        this.updateHighlightPosition()
        this.sphereDirty = true
        this.needsPaint = true
        this.emit('zoom')
        if (t >= 1) this.zoomAnim = null
        else continueAnimation = true
      }

      if (this.kineticRunning) {
        const dt = (now - this.kineticLastTime) / 1000
        this.kineticLastTime = now
        if (dt > this.kineticMaximumFrameTime) {
          this.stopKineticRotation(true)
        } else if (dt > 0) {
          const step = M.advanceKineticRotation({
            longitude: this.centreLongitude,
            latitude: this.centreLatitude,
            velocityX: this.kineticVelocityX,
            velocityY: this.kineticVelocityY
          }, dt, {
            deceleration: this.kineticDeceleration,
            scale: this.globeScale,
            longitudeSensitivity: this.longitudeSensitivity,
            latitudeSensitivity: this.latitudeSensitivity,
            minimumLatitude: -78,
            maximumLatitude: 78
          })
          this.kineticVelocityX = step.velocityX
          this.kineticVelocityY = step.velocityY
          this.centreLongitude = step.longitude
          this.centreLatitude = step.latitude
          this.needsPaint = true
          if (!step.active) this.finishKineticRotation()
          else continueAnimation = true
        }
      }

      if (this.needsPaint) {
        this.needsPaint = false
        this.paint()
      }
      if (continueAnimation) this.scheduleFrame()
    }

    // ----- hit testing ----------------------------------------------------------
    stationUnderPointer(x, y) {
      let nearest = null
      let nearestDistance = this.stationHitRadius * this.stationHitRadius
      for (const row of this.preparedStations) {
        if (!row.visible) continue
        const dx = row.screenX - x
        const dy = row.screenY - y
        const distance = dx * dx + dy * dy
        if (distance > nearestDistance) continue
        nearest = row.station
        nearestDistance = distance
      }
      return nearest
    }

    activateAt(x, y) {
      this.clearLandingHighlight()
      const station = this.stationUnderPointer(x, y)
      if (station) {
        this.emit('stationActivated', station)
        return
      }
      const globeRadius = this.radius
      const normalizedX = (x - this.width / 2) / globeRadius
      const normalizedY = -(y - this.height / 2) / globeRadius
      const coordinate = M.unproject(normalizedX, normalizedY, this.centreLatitude, this.centreLongitude)
      if (!coordinate) return
      const country = M.countryAt(this.hitCountries, coordinate.latitude, coordinate.longitude)
      if (!country || !country.code || country.code === '-99') return
      this.emit('countryActivated', String(country.code).toUpperCase(), String(country.name || country.code))
    }

    tooltipState() {
      if (this.pressed || (this.drag && this.drag.moved) || this.kineticRunning || this.zoomAnim) return null
      const station = this.hoveredStation || this.highlightedStation
      if (!station) return null
      const landing = !this.hoveredStation && Boolean(this.highlightedStation)
      return {
        station,
        landing,
        approximate: station.estimatedLocation === true,
        x: this.hoveredStation ? this.hoverX : this.highlightX,
        y: this.hoveredStation ? this.hoverY : this.highlightY
      }
    }

    setCursor() {
      if (this.zoomAnim) { this.canvas.style.cursor = 'default'; return }
      if (this.drag && this.drag.moved) { this.canvas.style.cursor = 'grabbing'; return }
      if (this.hoveredStation) { this.canvas.style.cursor = 'pointer'; return }
      this.canvas.style.cursor = 'grab'
    }

    localPoint(event) {
      const rect = this.canvas.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    bindEvents() {
      const canvas = this.canvas

      canvas.addEventListener('pointerdown', event => {
        if (event.button !== 0) return
        const point = this.localPoint(event)
        this.pressed = true
        const caughtKinetic = this.kineticRunning || Boolean(this.zoomAnim)
        this.stopKineticRotation(true)
        this.clearMotion()
        this.stopZoomAnimation()
        this.suppressNextTap = caughtKinetic
        this.hoveredStation = null
        this.emit('interaction')
        this.emit('visual')
        try { canvas.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
        this.drag = {
          pointerId: event.pointerId,
          startX: point.x,
          startY: point.y,
          lastX: point.x,
          lastY: point.y,
          lastTime: performance.now(),
          moved: false,
          samples: [{ x: point.x, y: point.y, t: performance.now() }]
        }
        this.setCursor()
        this.requestPaint()
      })

      canvas.addEventListener('pointermove', event => {
        const point = this.localPoint(event)
        const drag = this.drag
        if (drag && drag.pointerId === event.pointerId) {
          const now = performance.now()
          const dx = point.x - drag.lastX
          const dy = point.y - drag.lastY
          if (!drag.moved) {
            const distance = Math.hypot(point.x - drag.startX, point.y - drag.startY)
            if (distance <= 3) return
            drag.moved = true
            this.emit('interaction')
          }
          drag.lastX = point.x
          drag.lastY = point.y
          drag.lastTime = now
          drag.samples.push({ x: point.x, y: point.y, t: now })
          while (drag.samples.length > 2 && now - drag.samples[0].t > 120) drag.samples.shift()
          this.rotateByPointerDelta(dx, dy)
          this.setCursor()
          return
        }
        this.hoverX = point.x
        this.hoverY = point.y
        this.emit('pointerMoved')
        const next = this.kineticRunning || Boolean(this.zoomAnim) ? null : this.stationUnderPointer(point.x, point.y)
        const changed = next !== this.hoveredStation
        this.hoveredStation = next
        if (changed) {
          this.setCursor()
          this.emit('visual')
          this.requestPaint()
        }
      })

      const finishPointer = event => {
        const drag = this.drag
        if (!drag || drag.pointerId !== event.pointerId) return
        this.drag = null
        this.pressed = false
        try { canvas.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }
        if (event.type === 'pointercancel') {
          this.stopKineticRotation(false)
          this.suppressNextTap = false
          this.emit('visual')
          this.setCursor()
          return
        }
        if (drag.moved) {
          let vx = 0, vy = 0
          const now = performance.now()
          const samples = drag.samples
          if (samples.length >= 2) {
            const first = samples[0]
            const last = samples[samples.length - 1]
            const elapsed = last.t - first.t
            if (elapsed > 0 && now - last.t <= 100) {
              vx = (last.x - first.x) * 1000 / elapsed
              vy = (last.y - first.y) * 1000 / elapsed
            }
          }
          this.startKineticRotation(vx, vy)
        } else if (!this.suppressNextTap) {
          const point = this.localPoint(event)
          this.activateAt(point.x, point.y)
          this.hoveredStation = this.stationUnderPointer(point.x, point.y)
        }
        this.suppressNextTap = false
        this.setCursor()
        this.emit('visual')
        this.requestPaint()
      }
      canvas.addEventListener('pointerup', finishPointer)
      canvas.addEventListener('pointercancel', finishPointer)

      canvas.addEventListener('pointerleave', () => {
        if (this.drag) return
        if (this.hoveredStation) {
          this.hoveredStation = null
          this.setCursor()
          this.emit('visual')
          this.requestPaint()
        }
      })

      canvas.addEventListener('wheel', event => {
        event.preventDefault()
        this.emit('interaction')
        this.stopKineticRotation(true)
        this.clearMotion()
        this.stopZoomAnimation()
        this.suppressNextTap = false
        this.hoveredStation = null
        const factor = Math.exp(-event.deltaY / 600)
        this.globeScale = M.clamp(this.globeScale * factor, this.minimumScale, this.maximumScale)
        this.refreshCountryDetail()
        this.updateHighlightPosition()
        this.sphereDirty = true
        this.emit('zoom')
        this.emit('visual')
        this.requestPaint()
      }, { passive: false })
    }
  }

  window.TVGlobe = TVGlobe
})()