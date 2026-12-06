import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { map } from 'rxjs';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { ClinicBranch, LatLng, MapPinsService } from '../../../../../core/services/map-pins.service';
import { MapPickerComponent } from '../../../../../shared/map-pin/map-picker.component';

/**
 * A clinic's branches and their map pins. A branch pin is also the location
 * of every doctor whose main branch it is, so saving one says so.
 */
@Component({
  selector: 'app-clinic-branches',
  standalone: true,
  imports: [TPipe, MapPickerComponent],
  templateUrl: './clinic-branches.component.html',
  styleUrl: '../../../../../shared/map-pin/pin-list.css'
})
export class ClinicBranchesComponent implements OnInit {
  private pins = inject(MapPinsService);
  private i18n = inject(I18nService);

  readonly clinicId = input.required<number>();
  readonly clinicName = input<string | null>(null);
  readonly closed = output<void>();

  readonly rows = signal<ClinicBranch[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly editing = signal<ClinicBranch | null>(null);

  /** The ones still to do first; the API's order otherwise. */
  readonly branches = computed(() => {
    const list = this.rows();
    return [...list.filter(b => !b.has_pin), ...list.filter(b => b.has_pin)];
  });
  readonly missing = computed(() => this.rows().filter(b => !b.has_pin).length);

  readonly save = (pin: LatLng) => {
    const b = this.editing()!;
    return this.pins.setBranchPin(this.clinicId(), b.id, pin).pipe(
      map(res => {
        // The answer is the updated row: swapped in place, no second read.
        if (res && typeof res === 'object' && 'id' in res) {
          this.rows.update(list => list.map(r => (r.id === b.id ? { ...r, ...res } : r)));
        } else {
          this.load();
        }
        return res;
      })
    );
  };

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.pins.clinicBranches(this.clinicId()).subscribe({
      next: res => {
        // A plain list per the contract; a paged `{items}` is read the same way.
        const list = Array.isArray(res) ? res : ((res as { items?: ClinicBranch[] })?.items ?? []);
        this.rows.set(list);
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        this.error.set(err?.status === 403 ? 'map_pin.forbidden' : err?.error?.message || 'dialog.try_again');
      }
    });
  }

  title(b: ClinicBranch): string {
    return b.name || this.i18n.translate('map_pin.branch');
  }

  address(b: ClinicBranch): string | null {
    return [b.address, b.area, b.city].filter(Boolean).join(this.i18n.isRtl() ? '، ' : ', ') || null;
  }

  close(): void {
    this.closed.emit();
  }
}
