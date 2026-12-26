import { IS_DEMO } from '@/lib/demo-mode';
import { CircleQuestionMark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTooltip } from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

const TERMS = [
  {
    term: 'Points over a fill-in starter',
    short: 'Over fill-in',
    definition:
      'Projected points minus the points expected from a fill-in starter at the same position (the kind of player still available late). For example, 337 projected minus 204 for a fill-in starter is +133. This is usually more useful for drafting than raw projected points because it captures positional advantage.',
  },
  {
    term: 'Position tier',
    short: 'Tier',
    definition:
      'A group of players with similar projected value. The last player in a tier matters when the next group has a meaningful scoring drop.',
  },
  {
    term: 'Next-pick chance',
    short: 'Wait',
    definition:
      'The estimated chance that the player will still be available at your next selection. A low percentage means waiting is risky; a high percentage means you can probably address another position first.',
  },
  {
    term: 'Projected points',
    short: 'Proj.',
    definition:
      'The player\'s expected total fantasy points for the season in your scoring format. This measures total output, while points over a fill-in starter measure how much better that output is than an available fallback at the same position.',
  },
  {
    term: IS_DEMO ? 'Model rank and draft spot' : 'Expert rank and draft spot',
    short: IS_DEMO ? 'Rank / ADP' : 'ECR / ADP',
    definition: IS_DEMO
      ? 'Model rank orders players by an experimental projection model blended with Sleeper rank. ADP is the player\'s typical draft position. If the model ranks a player earlier than the typical draft spot, waiting may offer value—but only if the player is likely to remain available.'
      : 'ECR is the expert consensus rank. ADP is the player\'s typical draft position. If experts rank a player earlier than the typical draft spot, waiting may offer value—but only if the player is likely to remain available.',
  },
  {
    term: 'Risk',
    short: 'Risk',
    definition:
      'A combined view of availability and projection volatility. It is context for a decision, not a reason to automatically avoid a player.',
  },
] as const;

export function DraftGlossary(): React.ReactElement {
  return (
    <Dialog>
      <IconTooltip label="How scores work">
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label="How scores work">
          <CircleQuestionMark />
          <span className="draft-header-label">How scores work</span>
        </Button>
      </DialogTrigger>
      </IconTooltip>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Draft score glossary</DialogTitle>
          <DialogDescription>
            Plain-language definitions for the signals used in player rankings and recommendations.
          </DialogDescription>
        </DialogHeader>

        <dl className="space-y-4">
          {TERMS.map(({ term, short, definition }) => (
            <div key={term} className="rounded-md border bg-muted/20 p-3">
              <dt className="font-semibold">
                {term}
                <span className="ml-2 tabular-nums text-xs text-muted-foreground">
                  {short}
                </span>
              </dt>
              <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {definition}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
