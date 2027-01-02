import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_ORDER, QUALITY_ORDER, RULE_FIELDS, RULE_TEMPLATES, evaluateRules, isRuleActive, type GroupRule, type RuleCriterion, type RuleField } from '@nexus/core';
import { Badge, Button, IconButton, Sheet, Switch } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { organize, useOrganize } from '../state/organize';
import { useT, type MessageKey } from '../i18n';
import { ConfirmSheet, FormField, Notice, SettingsPage, SettingsRow, SettingsSection, SettingsState, useBack } from './settings/SettingsKit';
import './Organize.css';

type Draft = Omit<GroupRule, 'id'> & { id?: string };

const fieldKey = (f: RuleField) => `rules.field.${f}` as MessageKey;

/** Settings → Organization → Automatic rules: AND conditions → custom group, priority order, suggestions. */
export function GroupRules() {
  const t = useT();
  const navigate = useNavigate();
  const s = useOrganize();
  const channels = useChannels().data;
  const [draft, setDraft] = useState<Draft>();
  const [invalid, setInvalid] = useState(false);
  const [deleting, setDeleting] = useState<GroupRule>();
  const back = useBack('/settings/organize');
  const groupName = useMemo(() => new Map(s.groups.map((g) => [g.id, g.name])), [s.groups]);

  // Per-rule match counts, each rule evaluated on its own (what it would match if enabled).
  const matches = useMemo(() => {
    const m = new Map<string, number>();
    if (!channels) return m;
    for (const r of s.rules) m.set(r.id, evaluateRules(channels, [{ ...r, enabled: true }]).get(r.targetGroupId)?.length ?? 0);
    return m;
  }, [s.rules, channels]);

  // A condition as a short summary: the field's label without its form hint ("País é (código, ex. PT)" → "País é").
  const describe = (c: RuleCriterion) => `${t(fieldKey(c.field)).replace(/\s*\(.*\)\s*$/, '')}: ${c.field === 'category' ? t(`category.${c.value}` as MessageKey) : c.value}`;
  const criteriaKey = (cs: readonly RuleCriterion[]) => cs.map((c) => `${c.field}=${c.value.trim().toLocaleLowerCase()}`).sort().join('&');
  // A suggestion already added (same conditions) is not offered again.
  const added = new Set(s.rules.map((r) => criteriaKey(r.criteria)));
  const templates = RULE_TEMPLATES.filter((tpl) => !added.has(criteriaKey(tpl.criteria)));

  const save = () => {
    if (!draft) return;
    const criteria = draft.criteria.filter((c) => c.value.trim());
    if (!draft.targetGroupId || !criteria.length) { setInvalid(true); return; }
    const rule = { ...draft, criteria, name: draft.name.trim() || t('rules.untitled') };
    if (draft.id) organize.updateRule(draft.id, rule); else organize.addRule(rule);
    setDraft(undefined);
  };

  const addTemplate = (tpl: (typeof RULE_TEMPLATES)[number]) => {
    const name = t(`rules.group.${tpl.group}` as MessageKey);
    const existing = organize.get().groups.find((g) => g.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    const target = existing?.id ?? organize.createGroup(name);
    organize.addRule({ name: `${describe(tpl.criteria[0]!)} → ${name}`, enabled: false, targetGroupId: target, criteria: tpl.criteria.map((c) => ({ ...c })) });
  };

  const setCriterion = (i: number, patch: Partial<RuleCriterion>) => setDraft((d) => d && ({ ...d, criteria: d.criteria.map((c, j) => (j === i ? { ...c, ...patch, ...(patch.field ? { value: '' } : {}) } : c)) }));

  return (
    <SettingsPage title={t('organize.rules')} subtitle={t('organize.rulesHint')} onBack={back} className="organize">
      <SettingsSection title={t('organize.rules')} description={t('rules.priorityHint')}>
        <SettingsRow icon="plus" label={t('rules.add')} ariaLabel={t('rules.add')} disabled={s.groups.length === 0}
          onClick={() => { setInvalid(false); setDraft({ name: '', enabled: true, targetGroupId: s.groups[0]?.id ?? '', criteria: [{ field: 'nameContains', value: '' }] }); }} />
        {s.groups.length === 0 && <SettingsRow icon="folder" label={t('rules.noGroups')} ariaLabel={t('rules.noGroups')} onClick={() => navigate('/settings/organize/groups')} />}
      </SettingsSection>
      {s.rules.length === 0 ? <SettingsState kind="empty" compact icon="sparkle" title={t('rules.empty')} message={t('rules.emptyHint')} /> : (
        <SettingsSection title={t('rulesUi.yours', { count: s.rules.length })}>
          <ul className="organize-list" aria-label={t('organize.rules')}>
            {s.rules.map((r, i) => (
              <li key={r.id} className={`set-list-row${r.enabled ? '' : ' is-hidden'}`}>
                <button type="button" className="set-list-row__main" onClick={() => { setInvalid(false); setDraft({ ...r, criteria: r.criteria.map((c) => ({ ...c })) }); }} aria-label={`${t('rules.edit')}: ${r.name}`}>
                  <strong className="set-list-row__name">{r.name}</strong>
                  <span className="set-list-row__meta">
                    → {groupName.get(r.targetGroupId) ?? '—'} · {t('rules.matches', { count: matches.get(r.id) ?? 0 })}
                    {!r.enabled && <Badge tone="demo">{t('rules.off')}</Badge>}
                  </span>
                  {/* The conditions, unless the name already says exactly that (suggestions are named after them). */}
                  {!r.name.startsWith(r.criteria.map(describe).join(' · ')) && <span className="set-list-row__meta organize__criteria">{r.criteria.map(describe).join(' · ')}</span>}
                </button>
                <span className="set-list-row__actions">
                  <Switch checked={r.enabled} label={t('rules.enabled', { name: r.name })} disabled={!r.enabled && !isRuleActive({ ...r, enabled: true })} onChange={(v) => organize.updateRule(r.id, { enabled: v })} />
                  <IconButton icon="chevronRight" className="manage-up" label={t('organize.moveUp', { name: r.name })} disabled={i === 0} onClick={() => organize.moveRule(r.id, -1)} />
                  <IconButton icon="chevronRight" className="manage-down" label={t('organize.moveDown', { name: r.name })} disabled={i === s.rules.length - 1} onClick={() => organize.moveRule(r.id, 1)} />
                  <IconButton icon="trash" label={`${t('rules.delete')}: ${r.name}`} onClick={() => setDeleting(r)} />
                </span>
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
      <ConfirmSheet open={!!deleting} title={t('rules.delete')} message={deleting ? t('rules.deleteConfirm', { name: deleting.name }) : ''} confirmLabel={t('rules.delete')} tone="danger"
        onCancel={() => setDeleting(undefined)} onConfirm={() => { if (deleting) organize.deleteRule(deleting.id); setDeleting(undefined); }} />
      {templates.length > 0 && <SettingsSection title={t('rules.templates')} description={t('rules.templatesHint')} id="rules-templates">
        <ul className="organize-list">
          {templates.map((tpl) => (
            <li key={tpl.id} className="set-list-row">
              <span className="set-list-row__main"><strong className="set-list-row__name">{describe(tpl.criteria[0]!)} → {t(`rules.group.${tpl.group}` as MessageKey)}</strong></span>
              <Button variant="secondary" icon="plus" onClick={() => addTemplate(tpl)} aria-label={`${t('rules.useTemplate')}: ${describe(tpl.criteria[0]!)}`}>{t('rules.useTemplate')}</Button>
            </li>
          ))}
        </ul>
      </SettingsSection>}

      <Sheet open={!!draft} className="set-sheet" title={draft?.id ? t('rules.edit') : t('rules.add')} closeLabel={t('common.close')} onClose={() => setDraft(undefined)}>
        {draft && (
          <div className="organize__editor">
            <FormField label={t('rules.name')} value={draft.name} maxLength={120} onChange={(v) => setDraft({ ...draft, name: v })} />
            <label className="nx-field">
              <span className="nx-field__label">{t('rules.target')}</span>
              <select className="nx-field__input organize__select" value={draft.targetGroupId} onChange={(e) => setDraft({ ...draft, targetGroupId: e.target.value })}>
                {s.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            <h3 className="set-section__title">{t('rules.criteria')}</h3>
            {draft.criteria.map((c, i) => (
              <div key={i} className="organize__criterion">
                <select className="nx-field__input organize__select" aria-label={t('rules.field')} value={c.field} onChange={(e) => setCriterion(i, { field: e.target.value as RuleField })}>
                  {RULE_FIELDS.map((f) => <option key={f} value={f}>{t(fieldKey(f))}</option>)}
                </select>
                {c.field === 'category' || c.field === 'quality' ? (
                  <select className="nx-field__input organize__select" aria-label={t('rules.value')} value={c.value} onChange={(e) => setCriterion(i, { value: e.target.value })}>
                    <option value="">—</option>
                    {(c.field === 'category' ? [...CATEGORY_ORDER, 'adult'] : Object.keys(QUALITY_ORDER)).map((v) => <option key={v} value={v}>{c.field === 'category' ? t(`category.${v}` as MessageKey) : v}</option>)}
                  </select>
                ) : (
                  <input className="nx-field__input" aria-label={t('rules.value')} value={c.value} maxLength={200} onChange={(e) => setCriterion(i, { value: e.target.value })} />
                )}
                <IconButton icon="close" label={t('rules.removeCriterion')} disabled={draft.criteria.length === 1} onClick={() => setDraft({ ...draft, criteria: draft.criteria.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button variant="ghost" icon="plus" onClick={() => setDraft({ ...draft, criteria: [...draft.criteria, { field: 'nameContains', value: '' }] })}>{t('rules.addCriterion')}</Button>
            {invalid && <Notice tone="error" role="alert">{t('rules.invalid')}</Notice>}
            <Button block onClick={save}>{t('common.save')}</Button>
          </div>
        )}
      </Sheet>
    </SettingsPage>
  );
}
