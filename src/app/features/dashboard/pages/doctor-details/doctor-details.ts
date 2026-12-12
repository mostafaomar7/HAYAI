import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  REQUIRED_DOCUMENT_TYPES,
  DoctorDetails as DoctorDetailsModel,
  DoctorOverview,
  DoctorProfileService
} from '../../../../core/services/doctor-profile.service';
import { approvalStatusKey } from '../../../../core/services/approvals.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TPipe } from '../../../../core/i18n/t.pipe';
import { CairoDatePipe } from '../../../../shared/utils/cairo-time.util';
import { DoctorPapersComponent } from './doctor-papers.component';
import { DoctorRequestsComponent } from './doctor-requests.component';
import { DoctorPatientsComponent } from './doctor-patients.component';
import { DoctorRequestTableComponent } from './doctor-request-table.component';

export type DoctorTab = 'overview' | 'requests' | 'patients' | 'papers';
const TABS: DoctorTab[] = ['overview', 'requests', 'patients', 'papers'];

/**
 * One doctor, everything about them: the papers that used to live in
 * WhatsApp, the requests patients sent, the patients, and who is booked when.
 * The tab is in the URL (`?tab=papers`), so a link can open the right one.
 */
@Component({
  selector: 'app-doctor-details',
  standalone: true,
  imports: [
    CommonModule, RouterLink, TPipe, CairoDatePipe,
    DoctorPapersComponent, DoctorRequestsComponent, DoctorPatientsComponent, DoctorRequestTableComponent
  ],
  templateUrl: './doctor-details.html',
  styleUrls: ['../../../../shared/ui/dash-kit.css', './doctor-details.css']
})
export class DoctorDetails {
  private svc = inject(DoctorProfileService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private i18n = inject(I18nService);

  readonly tabs = TABS;
  readonly id = Number(this.route.snapshot.paramMap.get('id'));

  doctor = signal<DoctorDetailsModel | null>(null);
  loading = signal(true);
  /** 404 and 403 read differently: one is a bad link, the other a missing permission. */
  loadError = signal<string | null>(null);

  tab = signal<DoctorTab>('overview');
  /** The Overview's "upcoming" tile opens Requests on that filter. */
  requestsUpcoming = signal(false);

  overview = signal<DoctorOverview | null>(null);
  overviewLoading = signal(true);
  overviewFailed = signal(false);

  /** "2/3" in the header, from the details call; the Overview refines it. */
  papersUploaded = computed(() => {
    const o = this.overview();
    if (o) return o.documents.uploaded;
    // Required types with a file: several certificates are one paper, and the
    // optional clinic licence is not counted.
    const docs = this.doctor()?.verification_documents ?? [];
    return new Set(docs.map(d => d.document_type).filter(t => REQUIRED_DOCUMENT_TYPES.includes(t))).size;
  });
  readonly papersRequired = REQUIRED_DOCUMENT_TYPES.length;

  /** Statuses in a fixed order, then any the server added (a legacy `accepted`). */
  byStatus = computed(() => {
    const map = this.overview()?.requests.by_status ?? {};
    const order = ['pending', 'in_progress', 'accepted', 'completed', 'rejected', 'cancelled'];
    const keys = [...order.filter(k => k in map), ...Object.keys(map).filter(k => !order.includes(k))];
    return keys.map(k => ({ key: k, count: Number(map[k]) || 0 }));
  });

  constructor() {
    const t = this.route.snapshot.queryParamMap.get('tab') as DoctorTab | null;
    if (t && TABS.includes(t)) this.tab.set(t);
    this.loadDoctor();
    this.loadOverview();
  }

  loadDoctor() {
    if (!Number.isFinite(this.id) || this.id <= 0) {
      this.loading.set(false);
      this.loadError.set('doctor_page.not_found');
      return;
    }
    this.svc.details(this.id).subscribe({
      next: d => { this.doctor.set(d); this.loading.set(false); },
      error: err => {
        this.loading.set(false);
        this.loadError.set(err?.status === 404 ? 'doctor_page.not_found'
          : err?.status === 403 ? 'doctor_page.no_access' : 'doctor_page.load_failed');
      }
    });
  }

  loadOverview() {
    if (!Number.isFinite(this.id) || this.id <= 0) return;
    this.overviewLoading.set(true);
    this.svc.overview(this.id).subscribe({
      next: o => { this.overview.set(o); this.overviewLoading.set(false); this.overviewFailed.set(false); },
      error: () => { this.overviewLoading.set(false); this.overviewFailed.set(true); }
    });
  }

  setTab(t: DoctorTab, upcoming = false) {
    this.requestsUpcoming.set(t === 'requests' && upcoming);
    this.tab.set(t);
    this.router.navigate([], {
      queryParams: { tab: t === 'overview' ? null : t },
      queryParamsHandling: 'merge',
      replaceUrl: true
    });
  }

  /** A paper changed: the header count and the Overview's papers tile follow. */
  onPapersChanged() { this.loadOverview(); }

  approvalLabel(): string {
    return approvalStatusKey(this.doctor()?.status);
  }

  statusLabel(key: string): string {
    const k = `doctor_page.status.${key}`;
    const text = this.i18n.translate(k);
    return text === k ? key : text;
  }

  typeLabel(t: string): string {
    const k = `doctor_page.papers.type.${t}`;
    const text = this.i18n.translate(k);
    return text === k ? t : text;
  }

  missingLabel(): string {
    return (this.overview()?.documents.missing ?? []).map(t => this.typeLabel(t)).join('، ');
  }

  /**
   * Specialty · subspecialty · role, as text. The API sends each as an object
   * (`{ id, code, name, name_ar, name_en }`, `name` in the request's language),
   * older answers as a plain string; printing the object gave "[object Object]".
   * A subspecialty named like its specialty ("general") is said once.
   */
  /** `GET admin/doctors/{id}` names the doctor in `full_name` (and `user.name`), not `name`. */
  displayName = computed(() => {
    const d = this.doctor() as (DoctorDetailsModel & { full_name?: string | null; user?: { name?: string | null } | null }) | null;
    return (d?.name || d?.full_name || d?.user?.name || '').trim();
  });

  profileLine = computed(() => {
    const d = this.doctor();
    if (!d) return [];
    const parts: string[] = [];
    for (const v of [d.specialty, d.subspecialty, d.role] as unknown[]) {
      const text = nameOf(v);
      if (text && !parts.includes(text)) parts.push(text);
    }
    return parts;
  });

  initials(name?: string | null): string {
    const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
  }

  openActivity() {
    const d = this.doctor();
    if (!d) return;
    this.router.navigate(
      ['/dashboard/users', d.user_id ?? d.id, 'activity'],
      d.user_id ? {} : { queryParams: { id_type: 'doctor' } }
    );
  }
}

/** A lookup's display name, whether the API sent a string or `{ name, … }`. */
function nameOf(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const name = o['name'] ?? o['name_en'] ?? o['name_ar'];
    return typeof name === 'string' ? name.trim() : '';
  }
  return '';
}
