import {
  Component, ElementRef, NgZone, OnDestroy, afterNextRender, computed, inject, input, output, signal, viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { TPipe } from '../../core/i18n/t.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { AdminArea } from '../../core/services/admin-access.service';
import { LatLng } from '../../core/services/map-pins.service';
import { CanManageDirective } from '../directives/can-manage.directive';
import {
  DEFAULT_POINT, isDefaultPoint, loadGoogleMaps, mapsKey, onMapsAuthFailure, parseCoordinates, roundPin, validPin
} from './google-maps-loader';

/* eslint-disable @typescript-eslint/no-explicit-any */


/** Coordinates as the API sends them: numbers, sometimes strings, often null. */
export function toPin(lat: unknown, lng: unknown): LatLng | null {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') return null;
  const p = { latitude: Number(lat), longitude: Number(lng) };
  return validPin(p) ? p : null;
}

/**
 * Set or correct one map pin.
 *
 * The pin stays in the middle of the map and the admin moves the map under
 * it, the way the apps' pickers work. It opens on the current pin; without
 * one, on the address as Google finds it (marked as approximate). Nothing is
 * saved until the admin confirms, and the caller's `save` decides where.
 *
 * Without a Maps key (or if Google cannot load), the same dialog takes typed
 * coordinates or a pasted Google Maps link, so pins can be fixed before the
 * key exists.
 */
@Component({
  selector: 'app-map-picker',
  standalone: true,
  imports: [FormsModule, TPipe, CanManageDirective],
  templateUrl: './map-picker.component.html',
  styleUrl: './map-picker.component.css'
})
export class MapPickerComponent implements OnDestroy {
  private zone = inject(NgZone);
  private i18n = inject(I18nService);

  /** Already translated: the name of what is being pinned. */
  readonly title = input.required<string>();
  readonly address = input<string | null | undefined>(null);
  readonly latitude = input<unknown>(null);
  readonly longitude = input<unknown>(null);
  /** The permission the save needs; the button is hidden without it. */
  readonly area = input.required<AdminArea>();
  /** A translation key shown above the buttons, e.g. who else the pin moves. */
  readonly note = input<string | null>(null);
  readonly save = input.required<(pin: LatLng) => Observable<unknown>>();
  /** A link to offer in the paste field, e.g. the one the doctor saved in Partner. */
  readonly pasteValue = input<string | null | undefined>(null);

  readonly saved = output<unknown>();
  readonly closed = output<void>();

  private readonly mapEl = viewChild<ElementRef<HTMLElement>>('map');

  readonly hasKey = !!mapsKey();
  /** loading → ready, or off (no key, or Google did not load). */
  readonly mapState = signal<'loading' | 'ready' | 'off'>(this.hasKey ? 'loading' : 'off');
  readonly current = computed(() => toPin(this.latitude(), this.longitude()));

  lat = '';
  lng = '';
  paste = '';
  search = '';
  readonly approximate = signal(false);
  readonly notFound = signal(false);
  readonly pasteError = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly fieldErrors = signal<{ latitude?: string; longitude?: string }>({});

  private map: any = null;
  private maps: any = null;
  private geocoder: any = null;
  private listeners: any[] = [];

  readonly pin = signal<LatLng | null>(null);

  constructor() {
    afterNextRender(() => {
      const p = this.current();
      if (p) this.setFields(p);
      const link = this.pasteValue()?.trim();
      if (link) this.paste = link;
      if (this.hasKey) this.initMap();
    });
  }

  ngOnDestroy(): void {
    this.stopAuth();
    clearTimeout(this.giveUp);
    this.listeners.forEach(l => l?.remove?.());
    this.listeners = [];
    this.map = null;
  }

  private stopAuth: () => void = () => undefined;
  private giveUp: ReturnType<typeof setTimeout> | undefined;

  /** Typed coordinates instead: the map is not coming. */
  private mapOff(): void {
    clearTimeout(this.giveUp);
    this.listeners.forEach(l => l?.remove?.());
    this.listeners = [];
    this.map = null;
    this.geocoder = null;
    this.mapState.set('off');
  }

  private async initMap(): Promise<void> {
    // Google refusing the key, or a load that never finishes, both end in
    // the same place: the fields, with a line saying why there is no map.
    this.stopAuth = onMapsAuthFailure(() => this.zone.run(() => this.mapOff()));
    this.giveUp = setTimeout(() => {
      if (this.mapState() === 'loading') this.mapOff();
    }, 15000);
    const maps = await loadGoogleMaps(this.i18n.lang());
    if (this.mapState() === 'off') return;
    const el = this.mapEl()?.nativeElement;
    if (!maps || !el) return this.mapOff();
    try {
      const { Map } = await maps.importLibrary('maps');
      const { Geocoder } = await maps.importLibrary('geocoding');
      this.maps = maps;
      this.geocoder = new Geocoder();
      const start = this.current();
      // Outside Angular: dragging fires dozens of events a second, and only
      // the settled position matters.
      this.zone.runOutsideAngular(() => {
        this.map = new Map(el, {
          center: this.toGoogle(start ?? DEFAULT_POINT),
          zoom: start ? 17 : 11,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          clickableIcons: false,
          gestureHandling: 'greedy'
        });
        this.listeners.push(
          // A click moves the map so the clicked point sits under the pin.
          this.map.addListener('click', (e: any) => e.latLng && this.map.panTo(e.latLng)),
          this.map.addListener('idle', () => this.zone.run(() => this.fromMap()))
        );
      });
      // Refused while the libraries were loading: stay on the fields.
      if (this.mapState() === 'off') return this.mapOff();
      clearTimeout(this.giveUp);
      this.mapState.set('ready');
      if (!start && this.address()?.trim()) this.geocode(this.address()!.trim(), true);
    } catch {
      this.mapOff();
    }
  }

  private settled = false;
  /**
   * Whatever sits under the pin is the pin: each time the map comes to rest
   * (drag, zoom, click, search), the fields follow. The first rest after
   * opening is the map drawing itself, not a choice, so it changes nothing.
   */
  private fromMap(): void {
    if (!this.map) return;
    if (!this.settled) {
      this.settled = true;
      return;
    }
    const c = this.map.getCenter();
    const p = roundPin({ latitude: c.lat(), longitude: c.lng() });
    const before = this.pin();
    if (before && before.latitude === p.latitude && before.longitude === p.longitude) return;
    this.setFields(p);
    this.approximate.set(false);
  }

  private toGoogle(p: LatLng) {
    return { lat: p.latitude, lng: p.longitude };
  }

  private setFields(p: LatLng): void {
    this.lat = String(p.latitude);
    this.lng = String(p.longitude);
    this.pin.set(p);
    this.fieldErrors.set({});
  }

  private moveMap(p: LatLng, zoom = 17): void {
    if (!this.map) return;
    this.map.setCenter(this.toGoogle(p));
    this.map.setZoom(zoom);
  }

  /** Typed coordinates: checked, then the map follows. */
  fieldsChanged(): void {
    const lat = this.lat.trim();
    const lng = this.lng.trim();
    const p = toPin(lat, lng);
    this.pin.set(p);
    this.approximate.set(false);
    if (p) {
      this.fieldErrors.set({});
      this.moveMap(p);
    } else if (lat && lng && isDefaultPoint({ latitude: Number(lat), longitude: Number(lng) })) {
      // Saving stays off; say why rather than leave a greyed-out button.
      this.fieldErrors.set({ latitude: 'map_pin.default_point' });
    }
  }

  applyPaste(): void {
    const p = parseCoordinates(this.paste);
    this.pasteError.set(!p);
    if (!p) return;
    this.setFields(roundPin(p));
    this.approximate.set(false);
    this.moveMap(p);
    this.paste = '';
  }

  runSearch(): void {
    const q = this.search.trim();
    if (q) this.geocode(q, false);
  }

  /**
   * The address as Google finds it. When the dialog opened with no pin, the
   * result fills the fields too, marked approximate: a street address is
   * often a few hundred metres off, and the admin should look before saving.
   */
  private geocode(query: string, initial: boolean): void {
    if (!this.geocoder) return;
    this.notFound.set(false);
    this.geocoder
      .geocode({ address: query, region: 'EG' })
      .then((r: any) => {
        this.zone.run(() => {
          const loc = r?.results?.[0]?.geometry?.location;
          if (!loc) return this.notFound.set(true);
          const p = roundPin({ latitude: loc.lat(), longitude: loc.lng() });
          this.moveMap(p, 17);
          this.setFields(p);
          this.approximate.set(initial);
        });
      })
      .catch(() => this.zone.run(() => this.notFound.set(true)));
  }

  confirm(): void {
    const raw = { latitude: Number(this.lat.trim()), longitude: Number(this.lng.trim()) };
    if (this.lat.trim() && this.lng.trim() && isDefaultPoint(raw)) {
      // The API answers the same 422; saying it here saves the round trip.
      this.fieldErrors.set({ latitude: 'map_pin.default_point' });
      return;
    }
    const p = toPin(this.lat.trim(), this.lng.trim());
    if (!p) {
      this.fieldErrors.set({ latitude: 'map_pin.invalid', longitude: 'map_pin.invalid' });
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.fieldErrors.set({});
    this.save()(roundPin(p)).subscribe({
      next: res => {
        this.saving.set(false);
        this.saved.emit(res);
      },
      error: err => {
        this.saving.set(false);
        const body = err?.error ?? {};
        const bag = body.errors as Record<string, string[] | string> | undefined;
        const first = (v: string[] | string | undefined) => (Array.isArray(v) ? v[0] : v);
        if (bag && (bag['latitude'] || bag['longitude'])) {
          this.fieldErrors.set({ latitude: first(bag['latitude']), longitude: first(bag['longitude']) });
        }
        if (body.error_code === 'PIN_FROM_BRANCH') this.error.set('map_pin.from_branch');
        else if (err?.status === 404) this.error.set('map_pin.not_found');
        else if (err?.status === 403) this.error.set('map_pin.forbidden');
        else this.error.set(body.message || 'dialog.try_again');
      }
    });
  }

  close(): void {
    if (!this.saving()) this.closed.emit();
  }
}
