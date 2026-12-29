import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_DEVICE_STATUSES, HdDeviceStats } from '../../../../../core/services/hayai-doctors.service';
import { HdPage } from '../hd-shared';

/** The nine metrics, in the order the contract gives them. */
const METRICS = ['blood_glucose', 'body_temperature', 'weight', 'blood_pressure', 'heart_rate', 'heart_rate_daily', 'oxygen_saturation', 'sleep_session', 'activity_daily'];

/**
 * P4 D: smart devices, counts only. How many patients linked Apple Health or
 * Health Connect, how many Android phones have no Google services (the
 * Huawei measure), and how many readings arrived by when they were measured.
 * No patient, reading value or device name: the endpoint sends none.
 */
@Component({
  selector: 'app-hd-devices',
  standalone: true,
  imports: [CommonModule, TPipe],
  template: `
    <div class="page-container">
      <div class="card">
        <div class="card-head">
          <div>
            <h2>{{ 'hd.dev.title' | t }}</h2>
            <p class="sub">{{ 'hd.dev.subtitle' | t }}</p>
          </div>
          <div class="actions-area">
            @if (stats(); as st) { <span class="hint" data-generated>{{ 'hd.dev.generated' | t : { at: when(st.generated_at) } }}</span> }
            <button class="btn-secondary" data-act="refresh" [disabled]="loading()" (click)="load()">{{ 'common.refresh' | t }}</button>
          </div>
        </div>

        @if (loading() && !stats()) {
          <p class="table-hint">{{ 'common.loading' | t }}</p>
        } @else if (failed()) {
          <p class="table-hint" data-error="load">{{ (forbidden() ? 'hd.err.forbidden' : 'hd.load_failed') | t }} <button class="link-btn" (click)="load()">{{ 'common.retry' | t }}</button></p>
        } @else if (stats(); as st) {
          <div class="section" style="padding:0 20px">
            <h3>{{ 'hd.dev.connections' | t }}</h3>
            <div class="table-responsive">
              <table class="data-table" data-table="connections">
                <thead>
                  <tr>
                    <th>{{ 'hd.dev.platform' | t }}</th>
                    @for (s of statuses; track s) { <th>{{ 'hd.dev.st.' + s | t }}</th> }
                  </tr>
                </thead>
                <tbody>
                  @for (c of st.connections; track c.platform) {
                    <tr [attr.data-platform]="c.platform">
                      <td class="name-cell">{{ platformName(c.platform, c.platform_label) }}</td>
                      @for (s of statuses; track s) { <td [attr.data-st]="s" dir="ltr">{{ n(c.statuses[s]) }}</td> }
                    </tr>
                  } @empty { <tr><td [attr.colspan]="statuses.length + 1" class="table-hint">—</td></tr> }
                </tbody>
              </table>
            </div>
          </div>

          <div class="stat-grid" data-block="phones">
            <div class="stat-tile" data-stat="android_reported">
              <div class="num">{{ n(st.phones.android_reported) }}</div>
              <div class="lbl">{{ 'hd.dev.android_reported' | t }}</div>
            </div>
            <div class="stat-tile" data-stat="without_google_services">
              <div class="num">{{ n(st.phones.without_google_services) }} <span class="hint" data-share>{{ share(st) }}</span></div>
              <div class="lbl">{{ 'hd.dev.without_google' | t }}</div>
            </div>
            <div class="stat-tile" data-stat="health_connect_unavailable">
              <div class="num">{{ n(st.phones.health_connect_unavailable) }}</div>
              <div class="lbl">{{ 'hd.dev.hc_unavailable' | t }}</div>
            </div>
          </div>
          <p class="hint" style="padding:0 20px" data-note="huawei">{{ 'hd.dev.huawei_note' | t }}</p>

          <div class="section" style="padding:0 20px 16px">
            <h3>{{ 'hd.dev.readings' | t }}</h3>
            <div class="table-responsive">
              <table class="data-table" data-table="readings">
                <thead>
                  <tr>
                    <th>{{ 'hd.dev.metric' | t }}</th>
                    <th>{{ 'hd.dev.last_7' | t }}</th>
                    <th>{{ 'hd.dev.last_30' | t }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of readings(); track r.metric) {
                    <tr [attr.data-metric]="r.metric">
                      <td>{{ metricName(r.metric, r.metric_label) }}</td>
                      <td dir="ltr" data-col="7">{{ n(r.last_7_days) }}</td>
                      <td dir="ltr" data-col="30">{{ n(r.last_30_days) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="hint">{{ 'hd.dev.readings_note' | t }}</p>
          </div>
        }
      </div>
    </div>
  `,
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdDevicesPage extends HdPage {
  readonly statuses = HD_DEVICE_STATUSES;
  loading = signal(true);
  failed = signal(false);
  forbidden = signal(false);
  stats = signal<HdDeviceStats | null>(null);

  constructor() {
    super();
    this.load();
  }

  load(): void {
    this.loading.set(true); this.failed.set(false); this.forbidden.set(false);
    this.svc.deviceStats().subscribe({
      next: s => { this.stats.set(s); this.loading.set(false); },
      error: e => { this.loading.set(false); this.failed.set(true); this.forbidden.set((e as { status?: number })?.status === 403); }
    });
  }

  /** Every metric the server sent, the known nine first in contract order. */
  readings(): HdDeviceStats['readings'] {
    const list = this.stats()?.readings ?? [];
    const rank = (m: string) => { const i = METRICS.indexOf(m); return i < 0 ? 99 : i; };
    return [...list].sort((a, b) => rank(a.metric) - rank(b.metric));
  }

  n(v: number | null | undefined): string { return typeof v === 'number' && isFinite(v) ? v.toLocaleString('en') : '0'; }

  /** Phones without Google services as a share of the Android phones that reported. */
  share(st: HdDeviceStats): string {
    const all = st.phones.android_reported;
    if (!all) return '';
    return '(' + this.pct((st.phones.without_google_services / all) * 100) + ')';
  }

  platformName(key: string, apiLabel?: string): string { return this.ours('hd.dev.platform.' + key, apiLabel || key); }
  metricName(key: string, apiLabel?: string): string { return this.ours('hd.dev.metric.' + key, apiLabel || key); }
  private ours(key: string, fallback: string): string {
    const t = this.i18n.translate(key);
    return t === key ? fallback : t;
  }
}
