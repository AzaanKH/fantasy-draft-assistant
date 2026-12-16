import * as React from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { SUGGESTION_COUNT } from './SuggestionActionsContext';
import { useSuggestionShortcutScope, type SuggestionShortcutScope } from './suggestion-shortcut-preference';

const SCOPE_OPTIONS: readonly { readonly id: SuggestionShortcutScope; readonly label: string; readonly detail: string }[] = [
  { id: 'anywhere', label: 'On the clock, anywhere', detail: 'While you are on the clock, the number keys work from anywhere on the page.' },
  { id: 'focused', label: 'Only when the list is focused', detail: 'Keys act only after you move focus to the suggestion list, so screen-reader and switch navigation keys never draft a player.' },
];

/**
 * "Press 1–4" beside the suggestions heading. It opens the number-key preference: on the clock anywhere (the
 * default) or only with the list focused. The focused-list shortcuts always work.
 */
export function SuggestionShortcutHint({ className, count = SUGGESTION_COUNT, callFirst = false }: {
  readonly className?: string;
  /** Picks the keys reach: "Press 1" for one, "Press 1–3" for three. */
  readonly count?: number;
  /** The Assistant: key 1 is the call above the list, and 2 onward are the list's rows. */
  readonly callFirst?: boolean;
}): React.ReactElement {
  const [scope, setScope] = useSuggestionShortcutScope();
  const groupName = React.useId();
  const keys = count <= 1 ? '1' : `1–${String(count)}`;
  const spoken = count <= 1 ? '1' : `1 to ${String(count)}`;
  const target = callFirst && count > 1 ? `1 for the call or 2 to ${String(count)} for an option` : `${spoken} to act on that card`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn('suggestion-shortcut-hint', className)} aria-label={`Press ${keys}: number-key shortcut settings`}
          title={scope === 'anywhere' ? `On the clock, press ${target} anywhere on the page. Otherwise focus the list first.` : `Focus the suggestion list, then press ${target}.`}>
          Press <kbd>{keys}</kbd>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 text-xs">
        <fieldset>
          <legend className="text-sm font-semibold">Number-key shortcuts</legend>
          <p className="mt-1 text-muted-foreground">{callFirst && count > 1 ? `Key 1 takes the call's action, and 2 to ${String(count)} take that option's` : count <= 1 ? "Key 1 takes that card's action" : `Keys ${spoken} take that card's action`}: Draft, Record pick or Queue.</p>
          <div className="mt-3 space-y-2">
            {SCOPE_OPTIONS.map((option) => (
              <label key={option.id} className="flex cursor-pointer items-start gap-2">
                <input type="radio" name={groupName} className="mt-0.5 accent-primary" value={option.id} checked={scope === option.id}
                  onChange={() => { setScope(option.id); }} />
                <span>
                  <span className="block font-semibold">{option.label}</span>
                  <span className="block text-muted-foreground">{option.detail}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
