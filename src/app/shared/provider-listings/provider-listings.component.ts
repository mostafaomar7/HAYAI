import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { TPipe } from '../../core/i18n/t.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { DialogService } from '../../core/services/dialog.service';
import { ListingArea, ProviderListing, ProviderListingsService } from '../../core/services/provider-listings.service';
import { CanManageDirective } from '../directives/can-manage.directive';

const KNOWN_REASONS = ['no_plan', 'module_closed', 'removed_by_provider', 'removed_by_admin'];
const OPEN_REQUEST_CODES = ['PROVIDER_HAS_OPEN_REQUESTS', 'HOME_CARE_HAS_OPEN_REQUESTS'];

/**
 * A provider's listings in the patient app, one row each (a hospital can have
 * its profile, ICU centers, medical tourism centers and home care), with
 * "Remove listing" / "Restore". The account itself is not touched.
 */
@Component({
  selector: 'app-provider-listings',
  standalone: true,
  imports: [TPipe, CanManageDirective],
  styleUrl: '../map-pin/pin-list.css',
  styles: [`
    .lst-state { display: inline-block; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; margin-inline-start: 6px; }
    .lst-state.on { background: #ECFDF5; color: #047857; }
    .lst-state.off { background: #FEF2F2; color: #B91C1C; }
    .lst-state.plan { background: #FFFBEB; color: #B45309; }
    .loc-btn.danger { background: #fff; color: #B91C1C; border: 1px solid #FCA5A5; }
    .loc-btn[disabled] { opacity: .6; cursor: default; }
    .lst-warn { color: #B45309; font-size: 12px; margin-top: 4px; }
  `],
  template: `
<div class="loc-backdrop" (click)="close()">
  <div class="loc-modal" role="dialog" aria-modal="true" data-modal="listings" (click)="$event.stopPropagation()">
    <div class="loc-head">
      <div>
        <h3>{{ 'listings.title' | t }}</h3>
        @if (providerName()) { <p class="loc-sub">{{ providerName() }}</p> }
      </div>
      <button type="button" class="loc-close" [attr.aria-label]="'common.close' | t" (click)="close()">×</button>
    </div>

    <div class="loc-body">
      <div class="loc-info-box" data-note="what">{{ 'listings.intro' | t }}</div>
      @if (loading() && !rows().length) {
        <p class="loc-muted">{{ 'common.loading' | t }}</p>
      } @else if (error()) {
        <div class="loc-error" data-error="load">{{ error()! | t }}</div>
      } @else {
        @for (l of rows(); track l.type + ':' + l.id) {
          <div class="loc-row" [attr.data-listing]="l.type + ':' + l.id">
            <div class="loc-info">
              <div class="loc-name">
                {{ l.name || ('listings.no_name' | t) }}
                @if (l.removed) {
                  <span class="lst-state off" data-state="removed">{{ 'listings.state.removed' | t }}</span>
                } @else if (l.listing_hidden) {
                  <span class="lst-state plan" data-state="hidden">{{ 'listings.state.hidden' | t }}</span>
                } @else {
                  <span class="lst-state on" data-state="shown">{{ 'listings.state.shown' | t }}</span>
                }
              </div>
              <div class="loc-meta">{{ typeLabel(l.type) }} · #{{ l.id }}</div>
              @if (l.hidden_reason) { <div class="loc-meta" data-reason>{{ reasonLabel(l.hidden_reason) }}</div> }
              @if (l.open_requests_count) { <div class="loc-meta" data-open>{{ 'listings.open_requests' | t: { n: l.open_requests_count } }}</div> }
              @if (l.removed && planHides(l)) { <div class="lst-warn" data-warn="plan">{{ 'listings.plan_hides' | t }}</div> }
              @if (!l.removed && l.type === 'clinic') { <div class="loc-meta" data-note="clinic">{{ 'listings.clinic_note' | t }}</div> }
            </div>
            <ng-container *appCanManage>
              @if (l.removed) {
                <button type="button" class="loc-btn" data-act="restore" [disabled]="busy() === key(l)" (click)="restore(l)">{{ 'listings.restore' | t }}</button>
              } @else {
                <button type="button" class="loc-btn danger" data-act="remove" [disabled]="busy() === key(l)" (click)="remove(l)">{{ 'listings.remove' | t }}</button>
              }
            </ng-container>
          </div>
        } @empty {
          <p class="loc-muted" data-empty>{{ 'listings.none' | t }}</p>
        }
      }
    </div>

    <div class="loc-foot">
      <span class="loc-meta" style="margin-inline-end:auto">{{ 'listings.partner_note' | t }}</span>
      <button type="button" class="loc-btn-ghost" (click)="close()">{{ 'common.close' | t }}</button>
    </div>
  </div>
</div>
  `
})
export class ProviderListingsComponent implements OnInit {
  private svc = inject(ProviderListingsService);
  private dialog = inject(DialogService);
  private i18n = inject(I18nService);

  readonly area = input.required<ListingArea>();
  readonly providerId = input.required<number>();
  readonly providerName = input<string | null>(null);
  readonly closed = output<void>();

  readonly rows = signal<ProviderListing[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busy = signal<string | null>(null);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.list(this.area(), this.providerId()).subscribe({
      next: list => { this.rows.set(list ?? []); this.loading.set(false); },
      error: e => {
        this.loading.set(false);
        this.error.set(e?.status === 403 ? 'listings.no_access' : (e?.error?.message || 'listings.load_failed'));
      }
    });
  }

  close(): void { this.closed.emit(); }

  key(l: ProviderListing): string { return l.type + ':' + l.id; }

  typeLabel(type: string): string {
    const k = 'listings.type.' + type;
    const v = this.i18n.translate(k);
    return v === k ? type : v;
  }

  reasonLabel(reason: string): string {
    return KNOWN_REASONS.includes(reason) ? this.i18n.translate('listings.reason.' + reason) : reason;
  }

  planHides(l: ProviderListing): boolean { return l.hidden_reason === 'no_plan' || l.hidden_reason === 'module_closed'; }

  async remove(l: ProviderListing): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'listings.remove_title',
      text: l.type === 'clinic' ? 'listings.remove_text_clinic' : 'listings.remove_text',
      confirmText: 'listings.remove',
      danger: true,
      params: { name: l.name || '#' + l.id }
    });
    if (!ok) return;
    this.run(l, this.svc.remove(this.area(), this.providerId(), l), 'listings.removed_toast');
  }

  async restore(l: ProviderListing): Promise<void> {
    const ok = await this.dialog.confirm({
      title: 'listings.restore_title',
      text: this.planHides(l) ? 'listings.restore_text_plan' : 'listings.restore_text',
      confirmText: 'listings.restore',
      icon: 'question',
      params: { name: l.name || '#' + l.id }
    });
    if (!ok) return;
    this.run(l, this.svc.restore(this.area(), this.providerId(), l), 'listings.restored_toast');
  }

  private run(l: ProviderListing, call: ReturnType<ProviderListingsService['remove']>, toast: string): void {
    const k = this.key(l);
    this.busy.set(k);
    call.subscribe({
      next: row => {
        this.busy.set(null);
        if (row && typeof row === 'object' && 'removed' in row) {
          this.rows.update(list => list.map(r => (this.key(r) === k ? { ...r, ...row } : r)));
        } else {
          this.load();
        }
        this.dialog.toast('success', toast);
      },
      error: e => {
        this.busy.set(null);
        const code = e?.error?.error_code;
        const msg: string | undefined = e?.error?.message;
        if (OPEN_REQUEST_CODES.includes(code)) {
          const n = e?.error?.open_requests_count ?? e?.error?.data?.open_requests_count;
          if (typeof n === 'number') this.rows.update(list => list.map(r => (this.key(r) === k ? { ...r, open_requests_count: n } : r)));
          this.dialog.error('listings.open_requests_title', msg || 'listings.open_requests_text');
        } else if (e?.status === 404) {
          this.dialog.error('listings.not_found', msg);
          this.load();
        } else if (e?.status !== 403) {
          this.dialog.error('listings.failed', msg || 'dialog.try_again');
        }
      }
    });
  }
}
