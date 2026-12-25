'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getData, postData } from '@/lib/api';
import type { FarmMapFeatureView } from '@/components/farm-map/FarmMapClient';

type PlantationOption = { _id: string; blockId: string; location?: string; areaAcres?: number };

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
  return value.replaceAll('_', ' ');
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
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'error' | 'info'>('info');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | FeatureType>('all');

  const [featureType, setFeatureType] = useState<FeatureType>('hive');
  const [label, setLabel] = useState('');
  const [areaAcres, setAreaAcres] = useState('');
  const [notes, setNotes] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [ringText, setRingText] = useState('');
  const [source, setSource] = useState<'manual' | 'gps'>('manual');

  const center = useMemo<[number, number]>(() => {
    const point = features.find(feature =>
      feature.geometryType === 'Point' &&
      Array.isArray(feature.geometry?.coordinates) &&
      feature.geometry.coordinates.length >= 2
    );

    return point
      ? [point.geometry.coordinates[1], point.geometry.coordinates[0]]
      : [0.3476, 32.5825];
  }, [features]);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage('');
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

  function openCreateForm() {
    setFormOpen(true);
    setMessage('');
  }

  function pickMapPoint(lat: number, lon: number) {
    setLatitude(String(lat));
    setLongitude(String(lon));
    setSource('manual');
    setFeatureType(current => current === 'block' ? 'hive' : current);
    setFormOpen(true);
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
    setFeatureType('hive');
    setLabel('');
    setPlantationId('');
    setAreaAcres('');
    setNotes('');
    setLatitude('');
    setLongitude('');
    setRingText('');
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
        if (!plantationId) throw new Error('Select a Plantation Register block before saving its boundary.');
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

      if (featureType === 'block') payload.plantationId = plantationId;

      if (areaAcres.trim()) {
        const acres = Number(areaAcres);
        if (!Number.isFinite(acres) || acres < 0 || acres > 100000) {
          throw new Error('Recorded acres must be between 0 and 100,000.');
        }
        payload.areaAcres = acres;
      }

      if (notes.trim()) payload.notes = notes.trim();

      setSaving(true);
      await postData('/farm-map', payload);
      setMessage('Map feature saved successfully.');
      setMessageTone('success');
      resetForm();
      setFormOpen(false);
      await load();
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
      await load();
    } catch (error: any) {
      setMessage(error?.message || 'Could not archive this feature. Check your permissions.');
      setMessageTone('error');
    } finally {
      setArchivingId(null);
    }
  }

  const pointCount = features.filter(feature => feature.geometryType === 'Point').length;
  const blockCount = features.filter(feature => feature.featureType === 'block').length;

  const filteredFeatures = useMemo(() => {
    const query = search.trim().toLowerCase();
    return features.filter(feature => {
      const matchesType = typeFilter === 'all' || feature.featureType === typeFilter;
      const matchesSearch = !query || [
        feature.label,
        feature.blockCode,
        (typeof feature.plantationId === 'object'
  ? feature.plantationId?.blockId
  : feature.blockCode),
        feature.source,
        feature.notes,
      ].some(value => String(value || '').toLowerCase().includes(query));
      return matchesType && matchesSearch;
    });
  }, [features, search, typeFilter]);

  return (
    <main style={{ maxWidth: 1280, margin: '0 auto', display: 'grid', gap: 20 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <p style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', opacity: 0.65 }}>
            FORESTOS / LAND & SPATIAL DATA
          </p>
          <h1 style={{ marginBottom: 8 }}>Farm Mapping &amp; Geospatial Intelligence</h1>
          <p style={{ marginTop: 0 }}>
            Map farm blocks, eucalyptus areas, apiary sites, inspections and access points.
          </p>
          <p style={{ fontSize: 13, marginBottom: 0 }}>
            <strong>Data note:</strong> GPS and mapped geometry are operational references, not surveyed or legal boundaries and not proof of acreage.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh map'}
          </button>
          <button type="button" onClick={openCreateForm}>
            + Add feature
          </button>
        </div>
      </header>

      {message ? (
        <div
          className="card"
          role="status"
          aria-live="polite"
          style={{
            borderLeft: `4px solid ${messageTone === 'error' ? '#b42318' : messageTone === 'success' ? '#16803c' : '#64748b'}`,
          }}
        >
          {message}
        </div>
      ) : null}

      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>Map overview</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, opacity: 0.7 }}>Select a location on the map to start recording a point feature.</p>
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <span>Active features: <strong>{features.length.toLocaleString()}</strong></span>
            <span>Block polygons: <strong>{blockCount.toLocaleString()}</strong></span>
            <span>Point features: <strong>{pointCount.toLocaleString()}</strong></span>
          </div>
        </div>

        {loading && features.length === 0 ? (
          <p>Loading mapped features…</p>
        ) : (
          <FarmMapClient features={features} onMapPick={pickMapPoint} initialCenter={center} />
        )}

        <p style={{ fontSize: 12, margin: 0, opacity: 0.7 }}>
          OpenStreetMap tiles require an internet connection. Offline map tiles are not included.
        </p>
      </section>

      {formOpen ? (
        <section className="card" aria-labelledby="farm-map-form-title">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <h2 id="farm-map-form-title" style={{ marginBottom: 6 }}>Add a map feature</h2>
              <p style={{ marginTop: 0, fontSize: 13, opacity: 0.75 }}>
                Record a point or link a new block boundary to an existing Plantation Register record.
              </p>
            </div>
            <button type="button" onClick={() => setFormOpen(false)} disabled={saving}>Close</button>
          </div>

          <form onSubmit={save} style={{ display: 'grid', gap: 12, maxWidth: 820 }}>
            <label>
              Feature type
              <select value={featureType} onChange={event => setFeatureType(event.target.value as FeatureType)}>
                <option value="block">Farm block boundary</option>
                <option value="hive">Hive / apiary point</option>
                <option value="inspection_point">Inspection point</option>
                <option value="access_point">Access point / gate</option>
                <option value="other">Other point</option>
              </select>
            </label>

            <label>
              Feature label
              <input value={label} onChange={event => setLabel(event.target.value)} maxLength={100} required placeholder="e.g. Block A or Hive 01" />
            </label>

            {featureType === 'block' ? (
              <label>
                Plantation Register block <span aria-hidden="true">*</span>
                <select
                  value={plantationId}
                  onChange={event => {
                    const selected = plantations.find(row => row._id === event.target.value);
                    setPlantationId(event.target.value);
                    if (selected) setLabel(selected.blockId);
                  }}
                  required
                  disabled={plantationsLoading || plantations.length === 0}
                >
                  <option value="">Select a registered block…</option>
                  {plantations.map(row => (
                    <option key={row._id} value={row._id}>
                      {row.blockId} — {row.location || 'Location not set'} ({Number(row.areaAcres || 0).toLocaleString()} registered acres)
                    </option>
                  ))}
                </select>
                <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>
                  The block code is derived from Plantation Register; it cannot be entered independently.
                </span>
                {plantations.length === 0 && !plantationsLoading ? (
                  <span style={{ display: 'block', fontSize: 12 }}>
                    No plantation blocks are available in the active organisation. Create the block in Plantation Register first.
                  </span>
                ) : null}
              </label>
            ) : null}

            <label>
              Mapped / field-recorded acres (optional; does not change registered acreage)
              <input type="number" min="0" max="100000" step="0.01" value={areaAcres} onChange={event => setAreaAcres(event.target.value)} />
            </label>

            {featureType === 'block' ? (
              <label>
                Boundary vertices (latitude,longitude)
                <textarea
                  rows={6}
                  value={ringText}
                  onChange={event => setRingText(event.target.value)}
                  placeholder={'0.123456,32.123456\n0.123500,32.123900\n0.123100,32.123800'}
                  required
                />
                <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>
                  Enter one vertex per line. The first point will be repeated automatically to close the polygon.
                </span>
              </label>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button type="button" onClick={useGps} disabled={gpsBusy}>
                    {gpsBusy ? 'Reading GPS…' : 'Capture device GPS'}
                  </button>
                  <span style={{ fontSize: 13, opacity: 0.75 }}>
                    Coordinate source: {source === 'gps' ? 'Device GPS' : 'Manual / map selection'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 }}>
                  <label>
                    Latitude
                    <input value={latitude} onChange={event => { setLatitude(event.target.value); setSource('manual'); }} inputMode="decimal" />
                  </label>
                  <label>
                    Longitude
                    <input value={longitude} onChange={event => { setLongitude(event.target.value); setSource('manual'); }} inputMode="decimal" />
                  </label>
                </div>
              </>
            )}

            <label>
              Notes (optional)
              <textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} maxLength={500} />
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="submit" disabled={saving || gpsBusy}>
                {saving ? 'Saving feature…' : 'Save map feature'}
              </button>
              <button type="button" onClick={() => { resetForm(); setMessage('Form cleared.'); setMessageTone('info'); }} disabled={saving}>
                Clear form
              </button>
              <button type="button" onClick={() => setFormOpen(false)} disabled={saving}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : (
        <section className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>Feature entry</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, opacity: 0.7 }}>The data-entry form is closed. Open it when you are ready to add a feature.</p>
          </div>
          <button type="button" onClick={openCreateForm}>+ Add feature</button>
        </section>
      )}

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>Feature register</h2>
            <p style={{ margin: 0, fontSize: 13, opacity: 0.7 }}>
              {filteredFeatures.length.toLocaleString()} of {features.length.toLocaleString()} active features
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search label or block…"
              aria-label="Search map features"
            />
            <select value={typeFilter} onChange={event => setTypeFilter(event.target.value as 'all' | FeatureType)} aria-label="Filter by feature type">
              <option value="all">All feature types</option>
              <option value="block">Blocks</option>
              <option value="hive">Hives / apiaries</option>
              <option value="inspection_point">Inspection points</option>
              <option value="access_point">Access points</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>

        {loading && features.length === 0 ? (
          <p>Loading feature register…</p>
        ) : filteredFeatures.length === 0 ? (
          <p>{features.length === 0 ? 'No active map features recorded yet. Add a hive point or farm block boundary to begin.' : 'No features match the current search and filter.'}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>Type</th>
                  <th>Plantation link</th>
                  <th>Recorded acres</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredFeatures.map((feature, index) => (
                  <tr key={feature._id || `${feature.label}-${index}`}>
                    <td>
                      <strong>{feature.label}</strong>
                      {feature.notes ? <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>{feature.notes}</span> : null}
                    </td>
                    <td>{featureTypeLabel(feature.featureType)}</td>
                    <td>{(typeof feature.plantationId === 'object' ? feature.plantationId.blockId : feature.blockCode) || 'Unlinked legacy feature'}</td>
                    <td>{typeof feature.areaAcres === 'number' ? feature.areaAcres.toLocaleString() : '—'}</td>
                    <td>{feature.source || '—'}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => void archive(feature._id)}
                        disabled={!feature._id || archivingId !== null}
                      >
                        {archivingId === feature._id ? 'Archiving…' : 'Archive'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <footer style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 12, opacity: 0.65 }}>
        <span>FORESTOS · FARM MAPPING</span>
        <span>Geospatial records are subject to field verification.</span>
      </footer>
    </main>
  );
}
