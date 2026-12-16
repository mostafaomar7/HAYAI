import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HD_APPLICATION_TABS, HdApplication, HdSpecialty } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { debounce } from '../../../../../shared/utils/debounce.util';
import { HdPage } from '../hd-shared';

/** The review queue, newest first. "Open" (still being decided) is the default tab. */
@Component({
  selector: 'app-hd-applications',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-applications.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdApplicationsPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly tabs = HD_APPLICATION_TABS;
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdApplication[]>([]);
  total = signal(0);
  page = signal(1);
  specialties = signal<HdSpecialty[]>([]);

  status = signal<string>('open');
  specialtyId = signal<string>('');
  q = signal('');

  onSearch = debounce((v: string) => { this.q.set(v.trim()); this.page.set(1); this.sync(); });

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    this.status.set(qp.get('status') || 'open');
    this.specialtyId.set(qp.get('care_specialty_id') || '');
    this.q.set(qp.get('q') || '');
    this.page.set(Number(qp.get('page')) || 1);
    this.svc.specialties().subscribe({ next: l => this.specialties.set(l ?? []), error: () => {} });
    this.load();
  }

  /** Filters live in the URL, so Back from an application returns to the same list. */
  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        status: this.status() === 'open' ? null : this.status(),
        care_specialty_id: this.specialtyId() || null,
        q: this.q() || null,
        page: this.page() > 1 ? this.page() : null
      }
    });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.applications({
      status: this.status() || null,
      care_specialty_id: this.specialtyId() ? Number(this.specialtyId()) : null,
      q: this.q() || null,
      page: this.page(),
      per_page: this.perPage
    }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  setStatus(s: string): void { this.status.set(s); this.page.set(1); this.sync(); }
  setSpecialty(v: string): void { this.specialtyId.set(v); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  tabLabel(t: string): string {
    return t === 'open' ? 'hd.app.tab_open' : this.label('application_statuses', t);
  }
}
