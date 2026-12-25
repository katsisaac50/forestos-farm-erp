'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getData, patchData, postData } from '@/lib/api';
import type { FarmMapFeatureView } from '@/components/farm-map/FarmMapClient';
import './farm-map.css';
import { Badge, Callout, CollapsibleSection, FormSection, MetricCard, NoticeBanner, Segmented } from '@/components/shared/FarmManagementUI';

type PlantationOption = { _id: string; blockId: string; location?: string; areaAcres?: number };
type BoundaryRevision = { revision: number; geometry: any; areaAcres?: number; notes?: string; changedBy: string; changedAt: string; reason: string };

const FarmMapClient = dynamic(
  () => import('@/components/farm-map/FarmMapClient'),
  {
    ssr: false,
    loading: () => <div className="card">Loading map…</div>,
  },
);

type FeatureType = 'block' | 'hive' | 'inspection_point' | 'access_point' | 'other';
type GeometryType = 'Point' | 'Polygon';

function parseRing(text: string): number[][] {
  const points = text
    .split(/\n|;/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const values = line.split(',').map(value => Number(value.trim()));
      if (values.length !== 2 || !values.every(Number.isFinite)) {
        throw new Error('Each boundary line must contain latitude,longitude.');
      }

      const [latitude, longitude] = values;
      if (
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
      ) {
        throw new Error('A boundary coordinate is outside the valid latitude or longitude range.');
      }

      return [longitude, latitude];
    });

  if (points.length < 3) {
    throw new Error('Enter at least three boundary vertices.');
  }

  if (
    points[0][0] !== points[points.length - 1][0] ||
    points[0][1] !== points[points.length - 1][1]
  ) {
    points.push([...points[0]]);
  }

  if (points.length > 501) {
    throw new Error('A boundary can contain a maximum of 500 vertices.');
  }

  const unique = new Set(points.slice(0, -1).map(point => point.join(',')));
  if (unique.size < 3) {
    throw new Error('A boundary needs at least three unique vertices.');
  }

  // Reject degenerate rings with zero planar area.
  let twiceArea = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    twiceArea += current[0] * next[1] - next[0] * current[1];
  }
  if (Math.abs(twiceArea) < 1e-12) {
    throw new Error('The boundary has no measurable enclosed area. Check the vertices.');
  }

  return points;
}

function extractFeatures(value: any): FarmMapFeatureView[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.items)) return value.data.items;
  if (Array.isArray(value?.features)) return value.features;
  return [];
}

function featureTypeLabel(value: string): string {
  return value
    .replaceAll('_', ' ')
    .replace(/\b\w/g, character => character.toUpperCase());
}

export default function FarmMapPage() {
  const [features, setFeatures] = useState<FarmMapFeatureView[]>([]);
  const [plantations, setPlantations] = useState<PlantationOption[]>([]);
  const [plantationsLoading, setPlantationsLoading] = useState(false);
  const [plantationId, setPlantationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [editingFeature, setEditingFeature] = useState<FarmMapFeatureView | null>(null);
  const [editReason, setEditReason] = useState('');
  const [completeBoundary, setCompleteBoundary] = useState(false);
  const [historyFeature, setHistoryFeature] = useState<FarmMapFeatureView | null>(null);
  const [restoringRevision, setRestoringRevision] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'error' | 'info'>('info');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'blocks' | 'points'>('all');

  const [featureType, setFeatureType] = useState<FeatureType>('block');
  const [label, setLabel] = useState('');
  const [areaAcres, setAreaAcres] = useState('');
  const [notes, setNotes] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [ringText, setRingText] = useState('');
  const [drawingEnabled, setDrawingEnabled] = useState(false);
  const [draftVertices, setDraftVertices] = useState<[number, number][]>([]);
  const [source, setSource] = useState<'manual' | 'gps'>('manual');

  const center = useMemo<[number, number]>(() => {
    const point = features.find(feature =>
      feature.geometryType === 'Point' &&
      Array.isArray(feature.geometry?.coordinates) &&
      feature.geometry.coordinates.length >= 2 &&
      Number.isFinite(Number(feature.geometry.coordinates[0])) &&
      Number.isFinite(Number(feature.geometry.coordinates[1]))
    );

    if (point) return [Number(point.geometry.coordinates[1]), Number(point.geometry.coordinates[0])];

    const block = features.find(feature =>
      feature.geometryType === 'Polygon' &&
      Array.isArray(feature.geometry?.coordinates?.[0]) &&
      feature.geometry.coordinates[0].length > 0
    );
    if (block) {
      const [longitude, latitude] = block.geometry.coordinates[0][0];
      if (Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))) {
        return [Number(latitude), Number(longitude)];
      }
    }

    // Kampala is the operational fallback for this Uganda-focused workspace.
    return [0.3476, 32.5825];
  }, [features]);

  const load = useCallback(async (options?: { preserveMessage?: boolean }) => {
    setLoading(true);
    if (!options?.preserveMessage) setMessage('');
    try {
      const response = await getData<any>('/farm-map');
      setFeatures(extractFeatures(response));
      setPlantationsLoading(true);
      try {
        const plantationResponse = await getData<any>('/plantations');
        const plantationRows = Array.isArray(plantationResponse)
          ? plantationResponse
          : Array.isArray(plantationResponse?.items)
            ? plantationResponse.items
            : Array.isArray(plantationResponse?.data)
              ? plantationResponse.data : [];
        setPlantations(plantationRows.filter((row: any) => row?._id && row?.blockId));
      } catch {
        setPlantations([]);
        setMessage('Map features loaded, but Plantation Register records could not be loaded. Check your organisation selection and permissions.');
        setMessageTone('error');
      } finally {
        setPlantationsLoading(false);
      }
    } catch (error: any) {
      setMessage(error?.message || 'Could not load map features. Check your connection and sign-in status.');
      setMessageTone('error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function addBoundaryVertex(latitude: number, longitude: number) {
    const next = [...draftVertices, [latitude, longitude] as [number, number]];
    setDraftVertices(next);
    setRingText(next.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n'));
    setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
  }

  function calculateAreaAcres(vertices: [number, number][]): number {
    // Spherical polygon area estimate; operational reference only, not a survey.
    const earthRadiusMetres = 6378137;
    let sum = 0;
    for (let index = 0; index < vertices.length; index += 1) {
      const current = vertices[index];
      const next = vertices[(index + 1) % vertices.length];
      const latitude1 = current[0] * Math.PI / 180;
      const latitude2 = next[0] * Math.PI / 180;
      const longitudeDelta = (next[1] - current[1]) * Math.PI / 180;
      sum += longitudeDelta * (2 + Math.sin(latitude1) + Math.sin(latitude2));
    }
    const squareMetres = Math.abs(sum * earthRadiusMetres * earthRadiusMetres / 2);
    return squareMetres / 4046.8564224;
  }

  function finishBoundaryDrawing() {
    try {
      if (draftVertices.length < 3) {
        throw new Error('Add at least three boundary points before finishing the polygon.');
      }
      const text = draftVertices.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n');
      const ring = parseRing(text);
      const acres = calculateAreaAcres(draftVertices);
      if (!Number.isFinite(acres) || acres <= 0) {
        throw new Error('The drawn boundary has no measurable area. Add points around the actual perimeter.');
      }
      setRingText(ring.slice(0, -1).map(([lon, lat]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n'));
      setAreaAcres(acres.toFixed(2));
      setDrawingEnabled(false);
      setMessage(`Boundary captured with ${draftVertices.length} vertices. Approximate mapped area: ${acres.toFixed(2)} acres. Review before saving.`);
      setMessageTone('info');
    } catch (error: any) {
      setMessage(error?.message || 'Could not finish the boundary.');
      setMessageTone('error');
    }
  }

  function moveBoundaryVertex(index: number, lat: number, lon: number) {
    const next = draftVertices.map((point, pointIndex) =>
      pointIndex === index ? [lat, lon] as [number, number] : point
    );
    setDraftVertices(next);
    setRingText(next.map(([y, x]) => `${y.toFixed(6)},${x.toFixed(6)}`).join('\n'));
    setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
  }

  function removeBoundaryVertex(index: number) {
    const next = draftVertices.filter((_, pointIndex) => pointIndex !== index);
    setDraftVertices(next);
    setRingText(next.map(([y, x]) => `${y.toFixed(6)},${x.toFixed(6)}`).join('\n'));
    setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
  }

  function undoBoundaryVertex() {
    const next = draftVertices.slice(0, -1);
    setDraftVertices(next);
    setRingText(next.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n'));
    setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
  }

  function openEditBoundary(feature: FarmMapFeatureView) {
    if (feature.featureType !== 'block' || feature.geometryType !== 'Polygon') return;
    const ring = feature.geometry?.coordinates?.[0];
    if (!Array.isArray(ring) || ring.length < 4) {
      setMessage('This boundary geometry cannot be edited because its polygon ring is invalid.');
      setMessageTone('error');
      return;
    }
    const vertices = ring.slice(0, -1).map(([lon, lat]: number[]) => [lat, lon] as [number, number]);
    const linkedPlantationId = typeof feature.plantationId === 'string'
      ? feature.plantationId
      : feature.plantationId?._id || '';
    setEditingFeature(feature);
    setFeatureType('block');
    setPlantationId(linkedPlantationId);
    setLabel(feature.label);
    setNotes(feature.notes || '');
    setDraftVertices(vertices);
    setRingText(vertices.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n'));
    setAreaAcres(typeof feature.areaAcres === 'number' ? String(feature.areaAcres) : '');
    setCompleteBoundary(feature.coverageStatus === 'complete');
    setEditReason('');
    setDrawingEnabled(false);
    setFormOpen(true);
    setMessage(`Editing ${feature.blockCode || feature.label}. Drag map markers to move vertices, add points, or remove vertices below.`);
    setMessageTone('info');
  }

  async function restoreBoundary(feature: FarmMapFeatureView, revision: number) {
    const currentRevision = Number(feature.revision || 1);
    const reason = window.prompt(`Restore boundary revision ${revision}. Enter a reason:`);
    if (!reason?.trim()) return;
    setRestoringRevision(revision);
    try {
      await postData(`/farm-map/${encodeURIComponent(feature._id)}/boundary/restore/${revision}`, {
        reason: reason.trim(),
        expectedRevision: currentRevision,
      });
      setMessage(`Boundary revision ${revision} restored as a new revision.`);
      setMessageTone('success');
      await load({ preserveMessage: true });
      setHistoryFeature(null);
    } catch (error: any) {
      setMessage(error?.message || 'Could not restore the selected boundary revision.');
      setMessageTone('error');
    } finally {
      setRestoringRevision(null);
    }
  }

  function selectFeatureType(nextType: FeatureType) {
    setFeatureType(nextType);
    setPlantationId('');
    setLabel('');
    setAreaAcres('');
    setRingText('');
    setLatitude('');
    setLongitude('');
    setDraftVertices([]);
    setDrawingEnabled(false);
    setSource('manual');
    setMessage('');
  }

  function openCreateForm() {
    setEditingFeature(null);
    setEditReason('');
    setCompleteBoundary(false);
    // Start every new feature with a clean form; never reuse browser-restored sample values.
    setFeatureType('block');
    setPlantationId('');
    setLabel('');
    setAreaAcres('');
    setNotes('');
    setLatitude('');
    setLongitude('');
    setRingText('');
    setDrawingEnabled(false);
    setDraftVertices([]);
    setSource('manual');
    setFormOpen(true);
    setMessage('');
  }

  function pickMapPoint(lat: number, lon: number) {
    if (editingFeature) return;

    if (formOpen && featureType === 'block') {
      setMessage('You are creating a plantation boundary. Use “Draw boundary on map” to add perimeter vertices; a normal map click will not change the feature type.');
      setMessageTone('info');
      return;
    }

    if (!formOpen) {
      setFeatureType('hive');
      setPlantationId('');
      setLabel('');
      setAreaAcres('');
      setNotes('');
      setRingText('');
      setDraftVertices([]);
      setDrawingEnabled(false);
      setSource('manual');
      setFormOpen(true);
    }
    setLatitude(String(lat));
    setLongitude(String(lon));
    setSource('manual');
    setMessage('Map point selected. Complete the feature details and save to record it.');
    setMessageTone('info');
  }

  function useGps() {
    if (!navigator.geolocation) {
      setMessage('This browser does not provide device geolocation.');
      setMessageTone('error');
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      position => {
        setLatitude(position.coords.latitude.toFixed(6));
        setLongitude(position.coords.longitude.toFixed(6));
        setSource('gps');
        setGpsBusy(false);
        setMessage(
          `GPS captured. Device-reported accuracy: approximately ${Math.round(position.coords.accuracy)} m. This is not independently surveyed.`
        );
        setMessageTone('info');
      },
      error => {
        setGpsBusy(false);
        setMessage(`GPS could not be read: ${error.message}`);
        setMessageTone('error');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function resetForm() {
    setFeatureType('block');
    setLabel('');
    setPlantationId('');
    setAreaAcres('');
    setNotes('');
    setLatitude('');
    setLongitude('');
    setRingText('');
    setDrawingEnabled(false);
    setDraftVertices([]);
    setSource('manual');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setMessage('');
    try {
      if (!label.trim()) throw new Error('Enter a feature label.');

      let geometryType: GeometryType;
      let geometry: any;

      if (featureType === 'block') {
        if (!editingFeature && !plantationId) {
          throw new Error('Select a Plantation Register block before saving its boundary.');
        }
        geometryType = 'Polygon';
        geometry = {
          type: 'Polygon',
          coordinates: [parseRing(ringText)],
        };
      } else {
        geometryType = 'Point';
        const lat = Number(latitude);
        const lon = Number(longitude);

        if (
          !latitude.trim() || !longitude.trim() ||
          !Number.isFinite(lat) || !Number.isFinite(lon) ||
          lat < -90 || lat > 90 || lon < -180 || lon > 180
        ) {
          throw new Error('Select a point on the map, capture GPS, or enter valid coordinates.');
        }

        geometry = { type: 'Point', coordinates: [lon, lat] };
      }

      const payload: any = {
        featureType,
        geometryType,
        geometry,
        label: label.trim(),
        source,
      };

      if (featureType === 'block' && !editingFeature) payload.plantationId = plantationId;

      if (areaAcres.trim()) {
        const acres = Number(areaAcres);
        if (!Number.isFinite(acres) || acres < 0 || acres > 100000) {
          throw new Error('Recorded acres must be between 0 and 100,000.');
        }
        payload.areaAcres = acres;
      }

      if (notes.trim()) payload.notes = notes.trim();

      if (editingFeature && !editReason.trim()) {
        throw new Error('Enter a reason for this boundary adjustment before saving.');
      }

      // Start the loading state only after all client-side validation has passed.
      setSaving(true);
      if (editingFeature) {
        await patchData(`/farm-map/${encodeURIComponent(editingFeature._id)}/boundary`, {
          geometry,
          areaAcres: areaAcres.trim() ? Number(areaAcres) : undefined,
          notes: notes.trim() || undefined,
          reason: editReason.trim(),
          expectedRevision: Number(editingFeature.revision || 1),
          completeBoundary,
        });
      } else {
        await postData('/farm-map', payload);
      }
      const successMessage = editingFeature
        ? 'Plantation boundary updated. Previous geometry retained in version history.'
        : 'Map feature saved successfully.';
      resetForm();
      setEditingFeature(null);
      setFormOpen(false);
      setMessage(successMessage);
      setMessageTone('success');
      await load({ preserveMessage: true });
    } catch (error: any) {
      setMessage(error?.message || 'Could not save the map feature.');
      setMessageTone('error');
    } finally {
      setSaving(false);
    }
  }

  async function archive(id: string) {
    if (!id || archivingId) return;
    if (!window.confirm('Archive this map feature? It will be removed from the active register.')) return;

    setArchivingId(id);
    setMessage('');
    try {
      await postData(`/farm-map/${encodeURIComponent(id)}/archive`, {});
      setMessage('Feature archived successfully.');
      setMessageTone('success');
      await load({ preserveMessage: true });
    } catch (error: any) {
      setMessage(error?.message || 'Could not archive this feature. Check your permissions.');
      setMessageTone('error');
    } finally {
      setArchivingId(null);
    }
  }

  const pointCount = features.filter(feature => feature.geometryType === 'Point').length;
  const blockCount = features.filter(feature => feature.featureType === 'block').length;
  const mappedPlantationIds = new Set(features
    .filter(feature => feature.featureType === 'block')
    .map(feature => typeof feature.plantationId === 'object' ? feature.plantationId?._id : feature.plantationId)
    .filter(Boolean));
  const unmappedPlantations = plantations.filter(plantation => !mappedPlantationIds.has(plantation._id));

  const filteredFeatures = useMemo(() => {
    const query = search.trim().toLowerCase();
    return features.filter(feature => {
      const matchesType = typeFilter === 'all' || (typeFilter === 'blocks' ? feature.featureType === 'block' : feature.geometryType === 'Point');
      const matchesSearch = !query || [
        feature.label,
        feature.blockCode,
        (typeof feature.plantationId === 'object' ? feature.plantationId?.blockId : feature.blockCode),
        feature.source,
        feature.notes,
      ].some(value => String(value || '').toLowerCase().includes(query));
      return matchesType && matchesSearch;
    });
  }, [features, search, typeFilter]);

  return (
    <main className="farm-map-page">
      <header className="fm-page-header">
        <div className="fm-page-heading">
          <p className="fm-eyebrow">FORESTOS / LAND &amp; SPATIAL DATA</p>
          <h1>Farm Mapping &amp; Geospatial Intelligence</h1>
          <p className="fm-page-description">Map farm blocks, eucalyptus areas, apiary sites, inspections and access points.</p>
          <Callout title="Data governance" tone="warn">GPS and mapped geometry are operational references, not surveyed or legal boundaries and not proof of acreage.</Callout>
        </div>
        <div className="fm-header-actions">
          <button className="fm-btn fm-btn--secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh map'}
          </button>
          {!formOpen ? <button className="fm-btn fm-btn--primary" type="button" onClick={openCreateForm}>+ Add feature</button> : null}
        </div>
      </header>

      {message ? (
        <NoticeBanner message={message} tone={messageTone} />
      ) : null}

      <section className="fm-panel fm-map-panel">
        <div className="fm-panel-heading fm-map-heading">
          <div>
            <h2>Map overview</h2>
            <p>Select a location on the map to start recording a point feature.</p>
          </div>
          <div className="fm-stat-grid">
            <MetricCard label="Active features" value={features.length.toLocaleString()} detail="Current organisation" />
            <MetricCard label="Block polygons" value={blockCount.toLocaleString()} detail="Plantation boundaries" />
            <MetricCard label="Point features" value={pointCount.toLocaleString()} detail="Operational locations" />
            <MetricCard label="Not mapped blocks" value={unmappedPlantations.length.toLocaleString()} detail="Plantation Register" tone={unmappedPlantations.length ? 'warn' : 'success'} />
          </div>
        </div>

        {loading && features.length === 0 ? <div className="fm-map-loading" role="status">Loading mapped features…</div> : (
          <FarmMapClient
            features={features}
            onMapPick={pickMapPoint}
            initialCenter={center}
            drawingEnabled={drawingEnabled}
            draftVertices={draftVertices}
            onDrawVertex={addBoundaryVertex}
            onMoveDraftVertex={moveBoundaryVertex}
          />
        )}

        {drawingEnabled ? (
          <div className="fm-drawing-toolbar" role="status">
            <div className="fm-drawing-copy">
              <strong>Drawing mode · {label || 'Selected block'}</strong>
              <p>Click the map to add perimeter points. Use at least three points and trace the actual block edge.</p>
              <span>Vertices added: <strong>{draftVertices.length}</strong></span>
            </div>
            <div className="fm-actions">
              <button className="fm-btn fm-btn--secondary" type="button" onClick={undoBoundaryVertex} disabled={draftVertices.length === 0}>Undo last point</button>
              <button className="fm-btn fm-btn--success" type="button" onClick={finishBoundaryDrawing} disabled={draftVertices.length < 3}>Finish drawing</button>
              <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); }}>Cancel drawing</button>
            </div>
          </div>
        ) : null}
        <p className="fm-map-footnote">OpenStreetMap tiles require an internet connection. Offline map tiles are not included.</p>
      </section>

      {formOpen ? (
        <section className="fm-panel fm-form-panel" aria-labelledby="farm-map-form-title">
          <div className="fm-form-heading">
            <div>
              <h2 id="farm-map-form-title">{editingFeature ? `Edit boundary — ${editingFeature.blockCode || editingFeature.label}` : 'Add a map feature'}</h2>
              <p className="fm-form-hint">{editingFeature ? 'Adjust the saved boundary. Drag existing map vertices, add points by clicking the map, or remove vertices. The previous geometry will be retained in version history.' : 'Start with a registered plantation block. Select its record, then draw the perimeter directly on the map. Mapped area is an operational estimate and will not change registered acreage.'}</p>
              <p className="fm-form-description">Record a point or link a new block boundary to an existing Plantation Register record.</p>
            </div>
            <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); setFormOpen(false); setEditingFeature(null); }} disabled={saving}>Close</button>
          </div>

          <form className="fm-form" noValidate onSubmit={save}>
            {!editingFeature ? (
              <FormSection title="Feature type">
                <div className="fm-type-grid fm-form-span">
                  {([
                    ['block', '▱', 'Farm block boundary', 'Draw a registered plantation perimeter'],
                    ['hive', '♧', 'Hive / apiary', 'Record a hive or apiary location'],
                    ['inspection_point', '⌖', 'Inspection point', 'Mark a monitoring or inspection site'],
                    ['access_point', '↗', 'Access point / gate', 'Mark an entrance or track access'],
                    ['other', '＋', 'Other point', 'Record another operational location'],
                  ] as const).map(([key, icon, title, description]) => (
                    <button key={key} type="button" className={`fm-type-option ${featureType === key ? 'is-selected' : ''}`} aria-pressed={featureType === key} onClick={() => selectFeatureType(key)}>
                      <span className="fm-type-icon" aria-hidden="true">{icon}</span>
                      <span className="fm-type-copy"><strong>{title}</strong><small>{description}</small></span>
                      <span className="fm-type-check" aria-hidden="true">{featureType === key ? '✓' : ''}</span>
                    </button>
                  ))}
                </div>
              </FormSection>
            ) : null}

            <FormSection title="Feature details">
              {featureType === 'block' && !editingFeature ? (
                <label className="fm-field fm-form-span">
                  <span>Plantation Register block <span className="fm-required">*</span></span>
                  <select value={plantationId} onChange={event => {
                    const selected = plantations.find(row => row._id === event.target.value);
                    setPlantationId(event.target.value);
                    setLabel(selected ? selected.blockId : '');
                    setRingText(''); setAreaAcres(''); setDraftVertices([]); setDrawingEnabled(false);
                  }} required disabled={plantationsLoading || plantations.length === 0}>
                    <option value="">Select a registered block…</option>
                    {plantations.map(row => <option key={row._id} value={row._id}>{row.blockId} — {row.location || 'Location not set'} ({Number(row.areaAcres || 0).toLocaleString()} registered acres)</option>)}
                  </select>
                  <small>The block code is derived from Plantation Register; it cannot be entered independently.</small>
                  {plantations.length === 0 && !plantationsLoading ? <small className="fm-field-warning">No plantation blocks are available in the active organisation. Create the block in Plantation Register first.</small> : null}
                </label>
              ) : null}
              <label className="fm-field">
                <span>Feature label <span className="fm-required">*</span></span>
                <input value={label} onChange={event => setLabel(event.target.value)} maxLength={120} required placeholder={featureType === 'block' ? 'Derived from selected block' : 'Enter a clear feature name'} />
              </label>
              <label className="fm-field">
                <span>Calculated / field-recorded mapped acres</span>
                <input type="number" min="0" max="100000" step="0.01" value={areaAcres} onChange={event => setAreaAcres(event.target.value)} placeholder="Approximate mapped area" />
                <small>Operational estimate only. Does not change registered plantation acreage.</small>
              </label>
            </FormSection>

            {featureType === 'block' ? (
              <section className="fm-boundary-panel">
                <div className="fm-boundary-intro">
                  <h3>Boundary drawing</h3>
                  <p>Select a registered block, then draw or adjust its actual perimeter on the map.</p>
                </div>
                <div className="fm-boundary-actions">
                  <button className="fm-btn fm-btn--draw" type="button" onClick={() => {
                    if (!editingFeature && !plantationId) { setMessage('Select a Plantation Register block before drawing its boundary.'); setMessageTone('error'); return; }
                    if (!editingFeature) setDraftVertices([]);
                    setRingText(''); setAreaAcres(''); setDrawingEnabled(true);
                    setMessage('Boundary drawing is active. Click the map above to add perimeter points.'); setMessageTone('info');
                  }} disabled={(!editingFeature && !plantationId) || drawingEnabled || saving}>
                    {editingFeature ? 'Add points on map' : 'Draw boundary on map'}
                  </button>
                  {ringText.trim() ? <span className="fm-inline-status">Boundary captured — review vertices below.</span> : null}
                </div>
                <label className="fm-field">
                  <span>Boundary vertices (latitude, longitude)</span>
                  <textarea rows={6} value={ringText} onChange={event => setRingText(event.target.value)} placeholder={'Enter one real boundary vertex per line: latitude,longitude'} required />
                  <small>The first point is repeated automatically to close the polygon.</small>
                </label>
                {editingFeature ? (
                  <div className="fm-edit-controls">
                    <div>
                      <h4>Adjust existing vertices</h4>
                      <p>Drag markers on the map to move them. Remove individual points here, or add points using the map control.</p>
                    </div>
                    <div className="fm-vertex-list">
                      {draftVertices.map((point, index) => <button key={`vertex-${index}`} type="button" className="fm-btn fm-btn--quiet fm-btn--small" onClick={() => removeBoundaryVertex(index)} disabled={draftVertices.length <= 3}>Remove point {index + 1}</button>)}
                    </div>
                    <label className="fm-field">
                      <span>Change reason <span className="fm-required">*</span></span>
                      <input value={editReason} onChange={event => setEditReason(event.target.value)} maxLength={500} required placeholder="e.g. Corrected western edge after field verification" />
                    </label>
                    <label className="fm-checkbox-field">
                      <input type="checkbox" checked={completeBoundary} onChange={event => setCompleteBoundary(event.target.checked)} />
                      <span>I confirm this polygon represents the complete intended plantation boundary.</span>
                    </label>
                    <small>Revision {editingFeature.revision || 1} will be preserved before this change is saved.</small>
                  </div>
                ) : null}
              </section>
            ) : (
              <FormSection title="Point coordinates">
                <div className="fm-gps-row fm-form-span">
                  <button className="fm-btn fm-btn--secondary" type="button" onClick={useGps} disabled={gpsBusy}>{gpsBusy ? 'Reading GPS…' : 'Capture device GPS'}</button>
                  <span>Coordinate source: {source === 'gps' ? 'Device GPS' : 'Manual / map selection'}</span>
                </div>
                <label className="fm-field"><span>Latitude</span><input value={latitude} onChange={event => { setLatitude(event.target.value); setSource('manual'); }} inputMode="decimal" /></label>
                <label className="fm-field"><span>Longitude</span><input value={longitude} onChange={event => { setLongitude(event.target.value); setSource('manual'); }} inputMode="decimal" /></label>
              </FormSection>
            )}

            <FormSection title="Additional information">
              <label className="fm-field fm-form-span"><span>Notes (optional)</span><textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} maxLength={500} /></label>
            </FormSection>

            <div className="fm-form-actions">
              <button className="fm-btn fm-btn--primary" type="submit" disabled={saving || gpsBusy}>{saving ? 'Saving feature…' : editingFeature ? 'Save boundary changes' : 'Save map feature'}</button>
              {!editingFeature ? <button className="fm-btn fm-btn--secondary" type="button" onClick={() => { resetForm(); setMessage('Form cleared.'); setMessageTone('info'); }} disabled={saving}>Clear form</button> : null}
              <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); setFormOpen(false); setEditingFeature(null); }} disabled={saving}>Cancel</button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="fm-panel fm-register-panel">
        <div className="fm-register-heading">
          <div>
            <h2>Feature register</h2>
            <p>{filteredFeatures.length.toLocaleString()} of {features.length.toLocaleString()} active features</p>
          </div>
          <div className="fm-register-tools">
            <input className="fm-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search label or block…" aria-label="Search map features" />
            <Segmented options={[{key:'all',label:'All'}, {key:'blocks',label:'Blocks'}, {key:'points',label:'Points'}]} value={typeFilter} onChange={setTypeFilter} />
          </div>
        </div>

        {loading && features.length === 0 ? <div className="fm-empty">Loading feature register…</div> : filteredFeatures.length === 0 ? (
          <div className="fm-empty"><strong>{features.length === 0 ? 'No mapped features yet' : 'No matching features'}</strong><span>{features.length === 0 ? 'Add a plantation boundary or operational point to begin building your farm map.' : 'Try a different search term or filter.'}</span></div>
        ) : (
          <div className="fm-table-wrap">
            <table className="fm-register-table">
              <thead><tr><th>Feature</th><th>Type</th><th>Plantation link</th><th>Coverage</th><th>Mapped acres</th><th>Source</th><th>Actions</th></tr></thead>
              <tbody>{filteredFeatures.map((feature, index) => (
                <tr key={feature._id || `${feature.label}-${index}`}>
                  <td><strong>{feature.label}</strong>{feature.notes ? <small className="fm-record-note">{feature.notes}</small> : null}</td>
                  <td>{featureTypeLabel(feature.featureType)}</td>
                  <td>{(typeof feature.plantationId === 'object' ? feature.plantationId?.blockId : feature.blockCode) || <Badge label="Unlinked legacy" tone="warn" />}</td>
                  <td>{feature.featureType === 'block' ? <Badge label={feature.coverageStatus === 'complete' ? 'Fully mapped' : 'Partial coverage'} tone={feature.coverageStatus === 'complete' ? 'success' : 'info'} /> : <span className="fm-muted">—</span>}</td>
                  <td>{typeof feature.areaAcres === 'number' ? feature.areaAcres.toLocaleString() : '—'}</td>
                  <td>{feature.source || '—'}</td>
                  <td><div className="fm-row-actions">
                    {feature.featureType === 'block' ? <><button className="fm-btn fm-btn--secondary fm-btn--small" type="button" onClick={() => openEditBoundary(feature)}>Edit boundary</button><button className="fm-btn fm-btn--quiet fm-btn--small" type="button" onClick={() => setHistoryFeature(feature)}>History ({feature.boundaryHistory?.length || 0})</button></> : null}
                    <button className="fm-btn fm-btn--danger fm-btn--small" type="button" onClick={() => void archive(feature._id)} disabled={!feature._id || archivingId !== null}>{archivingId === feature._id ? 'Archiving…' : 'Archive'}</button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {historyFeature ? (
        <CollapsibleSection title={`Boundary version history — ${historyFeature.blockCode || historyFeature.label}`} open={true} onToggle={() => setHistoryFeature(null)} actionLabel="Close history">
          <p className="fm-history-summary">Current revision: {historyFeature.revision || 1}. Earlier geometries are retained for recovery.</p>
          {historyFeature.boundaryHistory?.length ? (
            <ol className="fm-history-list">{[...historyFeature.boundaryHistory].sort((a, b) => b.revision - a.revision).map((revision: BoundaryRevision) => (
              <li key={revision.revision} className="fm-history-item">
                <div className="fm-history-item-heading"><strong>Revision {revision.revision}</strong><span>{typeof revision.areaAcres === 'number' ? `${revision.areaAcres.toFixed(2)} acres` : 'Area not recorded'} · {new Date(revision.changedAt).toLocaleString()}</span></div>
                <p>Changed by: {revision.changedBy}</p><p>{revision.reason}</p>
                <button type="button" className="fm-btn fm-btn--secondary fm-btn--small" onClick={() => void restoreBoundary(historyFeature, revision.revision)} disabled={restoringRevision !== null}>{restoringRevision === revision.revision ? 'Restoring…' : 'Restore this revision'}</button>
              </li>
            ))}</ol>
          ) : <p>No previous boundary revisions are recorded yet.</p>}
        </CollapsibleSection>
      ) : null}

      <footer className="fm-page-footer"><span>FORESTOS · FARM MAPPING</span><span>Geospatial records are subject to field verification.</span></footer>
    </main>
  );
}
