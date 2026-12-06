import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { Observable, map } from 'rxjs';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { DoctorLocations, LatLng, MapPinsService } from '../../../../../core/services/map-pins.service';
import { MapPickerComponent } from '../../../../../shared/map-pin/map-picker.component';

/** One picker at a time: what it pins, where it opens, and where it saves. */
interface Editing {
  title: string;
  address: string | null;
  latitude: unknown;
  longitude: unknown;
  area: AdminArea;
  note: string | null;
  save: (pin: LatLng) => Observable<unknown>;
  pasteValue?: string | null;
}

/**
 * A doctor's map pins: their own clinic pin and one per place they work.
 *
 * A clinic doctor has no pin of their own — the backend copies their main
 * branch's location — so instead of the doctor pin they get their clinic's
 * branches, each with the branch picker (the `hospitals` area, like the rest
 * of the clinic routes).
 */
@Component({
  selector: 'app-doctor-locations',
  standalone: true,
  imports: [TPipe, MapPickerComponent],
  templateUrl: './doctor-locations.component.html',
  styleUrl: '../../../../../shared/map-pin/pin-list.css'
})
export class DoctorLocationsComponent implements OnInit {
  private pins = inject(MapPinsService);
  private i18n = inject(I18nService);

  readonly doctorId = input.required<number>();
  readonly doctorName = input<string | null>(null);
  /** A pin was saved: the list re-reads its "no pin" marks. */
  readonly changed = output<void>();
  readonly closed = output<void>();

  readonly data = signal<DoctorLocations | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly editing = signal<Editing | null>(null);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.pins.doctorLocations(this.doctorId()).subscribe({
      next: d => {
        this.data.set(d);
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.error.set(err?.status === 403 ? 'map_pin.forbidden' : err?.error?.message || 'dialog.try_again');
      }
    });
  }

  editDoctor(): void {
    const d = this.data()?.doctor;
    if (!d) return;
    this.editing.set({
      title: this.i18n.translate('map_pin.doctor_title', { name: d.name }),
      address: d.location_text,
      latitude: d.latitude,
      longitude: d.longitude,
      area: 'doctors',
      note: null,
      // The answer is the whole card: shown as is, no second read.
      save: pin => this.pins.setDoctorPin(d.id, pin).pipe(map(res => this.apply(res)))
    });
  }

  editPlace(placeId: number): void {
    const d = this.data();
    const place = d?.places.find(p => p.id === placeId);
    if (!d || !place) return;
    this.editing.set({
      title: place.name || this.i18n.translate('map_pin.place'),
      address: place.address,
      latitude: place.latitude,
      longitude: place.longitude,
      area: 'doctors',
      note: null,
      pasteValue: place.map_url,
      save: pin => this.pins.setPlacePin(d.doctor.id, place.id, pin).pipe(map(res => this.apply(res)))
    });
  }

  editBranch(branchId: number): void {
    const d = this.data();
    const branch = d?.branches.find(b => b.branch_id === branchId);
    const clinicId = d?.doctor.clinic_id;
    if (!d || !branch || !clinicId) return;
    this.editing.set({
      title: branch.branch_name || this.i18n.translate('map_pin.branch'),
      address: branch.address,
      latitude: branch.latitude,
      longitude: branch.longitude,
      area: 'hospitals',
      note: 'map_pin.branch_note',
      // The answer is the branch row; the doctor's own card is derived from
      // it server-side, so it is read again.
      save: pin => this.pins.setBranchPin(clinicId, branch.branch_id, pin).pipe(map(res => (this.load(), res)))
    });
  }

  private apply(res: DoctorLocations): DoctorLocations {
    if (res?.doctor) this.data.set(res);
    else this.load();
    return res;
  }

  saved(): void {
    this.editing.set(null);
    this.changed.emit();
  }

  close(): void {
    this.closed.emit();
  }
}
