import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TPipe } from '../../../../../core/i18n/t.pipe';
import { AdminArea } from '../../../../../core/services/admin-access.service';
import { HdSupportRow, hdErrorCode } from '../../../../../core/services/hayai-doctors.service';
import { PaginationComponent } from '../../../../../shared/ui/pagination.component/pagination.component';
import { HdPage } from '../hd-shared';

type State = 'waiting' | 'claimed' | 'mine';

/**
 * Part F: chats where the patient asked for customer service. Oldest request
 * first. Refreshed every 30 seconds while the page is open.
 */
@Component({
  selector: 'app-hd-support',
  standalone: true,
  imports: [CommonModule, TPipe, RouterLink, PaginationComponent],
  templateUrl: './hd-support.html',
  styleUrls: ['../../website/shared/website.shared.css', '../hd.css']
})
export class HdSupportPage extends HdPage {
  protected override area: AdminArea = 'hayai_doctors_support';
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly states: State[] = ['waiting', 'claimed', 'mine'];
  readonly perPage = 20;
  readonly pollMs = 30_000;

  loading = signal(true);
  failed = signal(false);
  items = signal<HdSupportRow[]>([]);
  total = signal(0);
  page = signal(1);
  state = signal<State>('waiting');
  claiming = signal<number | null>(null);

  constructor() {
    super();
    const qp = this.route.snapshot.queryParamMap;
    const s = qp.get('state') as State;
    this.state.set(this.states.includes(s) ? s : 'waiting');
    this.page.set(Number(qp.get('page')) || 1);
    this.load();
    const timer = setInterval(() => this.load(true), this.pollMs);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** `quiet`: the background refresh keeps the table on screen and says nothing on failure. */
  load(quiet = false): void {
    if (!quiet) { this.loading.set(true); this.failed.set(false); }
    this.svc.supportInbox({ state: this.state(), page: this.page(), per_page: this.perPage }).subscribe({
      next: r => { this.items.set(r.items); this.total.set(r.pagination.total); this.loading.set(false); this.failed.set(false); },
      error: () => { if (!quiet) { this.items.set([]); this.total.set(0); this.failed.set(true); this.loading.set(false); } }
    });
  }

  private sync(): void {
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { state: this.state() === 'waiting' ? null : this.state(), page: this.page() > 1 ? this.page() : null }
    });
    this.load();
  }

  setState(s: State): void { this.state.set(s); this.page.set(1); this.sync(); }
  goToPage(p: number): void { this.page.set(p); this.sync(); }

  requestStatus(r: HdSupportRow): string {
    return r.care_request ? this.label('request_statuses', r.care_request.status) : '—';
  }

  claim(r: HdSupportRow, ev: Event): void {
    ev.stopPropagation();
    this.claiming.set(r.id);
    this.svc.claimSupport(r.id).subscribe({
      next: () => { this.claiming.set(null); this.router.navigate(['/dashboard/hayai-doctors/support', r.id]); },
      error: e => {
        this.claiming.set(null);
        if (hdErrorCode(e) === 'SUPPORT_CLAIMED') { this.dialog.error('hd.su.claim_title', 'hd.code.SUPPORT_CLAIMED'); this.load(); return; }
        this.fail(e);
      }
    });
  }

  openChat(r: HdSupportRow): void { this.router.navigate(['/dashboard/hayai-doctors/support', r.id]); }
}
