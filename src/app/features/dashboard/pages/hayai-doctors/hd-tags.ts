import { Component, input, output, signal } from '@angular/core';
import { TPipe } from '../../../../core/i18n/t.pipe';

/**
 * A list of short phrases typed one at a time: Enter (or a comma) adds the
 * phrase, × removes it. Lengths and the count are checked here so the admin
 * sees the rule before the server does.
 */
@Component({
  selector: 'app-hd-tags',
  standalone: true,
  imports: [TPipe],
  template: `
    <div class="tags" [attr.data-tags]="name()">
      <div class="chips">
        @for (v of values(); track $index; let i = $index) {
          <span class="chip-x" [attr.dir]="dir()"><bdi>{{ v }}</bdi>
            @if (!readonly()) { <button type="button" (click)="remove(i)" aria-label="remove">×</button> }
          </span>
        } @empty { <span class="hint">{{ emptyText() | t }}</span> }
      </div>
      @if (!readonly() && values().length < max()) {
        <div class="tag-add">
          <input type="text" [attr.dir]="dir()" [attr.maxlength]="maxLen()" [value]="draft()"
                 [placeholder]="'hd.tags.placeholder' | t"
                 (input)="draft.set($any($event.target).value); error.set(null)"
                 (keydown.enter)="$event.preventDefault(); add()" (keydown)="comma($event)" />
          <button type="button" class="btn-secondary btn-sm" (click)="add()">{{ 'common.add' | t }}</button>
        </div>
      }
      @if (error(); as e) { <span class="field-error">{{ e | t : { min: minLen(), max: maxLen(), n: max() } }}</span> }
      <span class="hint">{{ 'hd.tags.count' | t : { n: values().length, max: max() } }}</span>
    </div>
  `,
  styles: [`
    .tags { display: flex; flex-direction: column; gap: 6px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip-x { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #EEF2FF; color: #3730A3; font-size: 12px; font-weight: 600; }
    .chip-x button { border: 0; background: none; color: inherit; cursor: pointer; padding: 0; font-size: 14px; line-height: 1; }
    .tag-add { display: flex; gap: 8px; }
    .tag-add button { white-space: nowrap; flex: none; padding: 7px 14px; border: 1px solid #E5E7EB; border-radius: 8px; background: #fff; color: #374151; font-size: 13px; font-weight: 600; font-family: inherit; cursor: pointer; }
    .tag-add button:hover { background: #F9FAFB; }
    .tag-add input { flex: 1; max-width: 320px; padding: 7px 10px; border: 1px solid #E5E7EB; border-radius: 8px; font-size: 13px; font-family: inherit; }
    .hint { font-size: 12px; color: #6B7280; }
    .field-error { font-size: 12px; color: #DC2626; }
  `]
})
export class HdTagsComponent {
  readonly values = input<string[]>([]);
  readonly name = input('');
  readonly max = input(30);
  readonly minLen = input(1);
  readonly maxLen = input(60);
  readonly dir = input<'ltr' | 'rtl'>('ltr');
  readonly readonly = input(false);
  readonly emptyText = input('hd.tags.empty');
  readonly valuesChange = output<string[]>();

  draft = signal('');
  error = signal<string | null>(null);

  comma(e: KeyboardEvent): void {
    if (e.key === ',' || e.key === '،') { e.preventDefault(); this.add(); }
  }

  add(): void {
    const v = this.draft().trim().replace(/\s+/g, ' ');
    if (!v) return;
    if (v.length < this.minLen() || v.length > this.maxLen()) { this.error.set('hd.tags.length'); return; }
    if (this.values().length >= this.max()) { this.error.set('hd.tags.too_many'); return; }
    if (this.values().some(x => x.toLowerCase() === v.toLowerCase())) { this.error.set('hd.tags.duplicate'); return; }
    this.valuesChange.emit([...this.values(), v]);
    this.draft.set('');
    this.error.set(null);
  }

  remove(i: number): void {
    const next = [...this.values()];
    next.splice(i, 1);
    this.valuesChange.emit(next);
  }
}
