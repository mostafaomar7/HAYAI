import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { HdMembership, HdRole, HdSpecialty, HdTeam } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { debounce } from '../../../../../shared/utils/debounce.util';
import { HdPage } from '../hd-shared';

const FILTERS = ['care_specialty_id', 'care_team_id', 'status', 'role', 'availability_status', 'q', 'awaiting_activation'] as const;
type Filter = typeof FILTERS[number];

/** Every member across specialties, with the filters the contract offers. */
@Component({
  selector: 'app-hd-members',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-members.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdMembersPage extends HdPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly roles: HdRole[] = ['member', 'team_leader', 'medical_supervisor'];
  readonly perPage = 20;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdMembership[]>([]);
  total = signal(0);
  page = signal(1);
  specialties = signal<HdSpecialty[]>([]);
  teams = signal<HdTeam[]>([]);
  f = signal<Record<Filter, string>>({ care_specialty_id: '', care_team_id: '', status: '', role: '', availability_status: '', q: '', awaiting_activation: '' });

  onSearch = debounce((v: string) => this.setFilter('q', v.trim()));

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const init = { ...this.f() };
    for (const k of FILTERS) init[k] = qp.get(k) ?? '';
    this.f.set(init);
    this.page.set(Number(qp.get('page')) || 1);
    this.svc.specialties().subscribe({ next: l => this.specialties.set(l ?? []), error: () => {} });
    if (init.care_specialty_id) this.loadTeams(Number(init.care_specialty_id));
    this.load();
  }

  private loadTeams(id: number): void {
    this.svc.teams(id).subscribe({ next: t => this.teams.set(t ?? []), error: () => this.teams.set([]) });
  }

  setFilter(k: Filter, v: string): void {
    const next = { ...this.f(), [k]: v };
    if (k === 'care_specialty_id') {
      next.care_team_id = '';
      this.teams.set([]);
      if (v) this.loadTeams(Number(v));
    }
    this.f.set(next);
    this.page.set(1);
    this.sync();
  }

  goToPage(p: number): void { this.page.set(p); this.sync(); }

  private sync(): void {
    const qp: Record<string, string | number | null> = {};
    for (const k of FILTERS) qp[k] = this.f()[k] || null;
    qp['page'] = this.page() > 1 ? this.page() : null;
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: qp });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.svc.memberships({ ...this.f(), page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); }
    });
  }

  title(m: HdMembership): string { return this.pick(m, 'display_title'); }
}
