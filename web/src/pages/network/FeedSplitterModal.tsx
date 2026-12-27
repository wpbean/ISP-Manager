import { toast } from 'sonner';
import { ArrowRight } from 'lucide-react';
import { coreTag, planTurnCore, type FiberNode, type NetIndex } from '@isp/shared';
import { errorMessage } from '@/lib/api';
import { useFeedSplitter } from '@/lib/queries';
import { Button, Modal } from '@/components/ui';
import { ColorDot } from './Inspector';

/** A used core leaving a TJ box, dropped on a splitter inside that box. */
export interface FeedDraft {
  linkId: string;
  splitterId: string;
}

/** Confirms turning a core around so it brings light back to its TJ box and feeds a splitter there. */
export function FeedSplitterModal({ draft, ix, onClose, onDone }: { draft: FeedDraft | null; ix: NetIndex; onClose: () => void; onDone: (splitterId: string) => void }) {
  const feed = useFeedSplitter();
  const link = draft ? ix.links.get(draft.linkId) : undefined;
  const splitter = draft ? ix.nodes.get(draft.splitterId) : undefined;
  const box = link ? ix.nodes.get(link.fromNodeId) : undefined;
  if (!draft || !link || !splitter || !box) return null;

  const plan = planTurnCore(ix, link);
  const blocked = 'error' in plan ? plan.error : null;
  const core = [coreTag(link), link.coreColor].filter(Boolean).join(' ');
  // New direction of the light: far end → … → this box → splitter.
  const path: FiberNode[] = 'error' in plan ? [] : [...plan.run.map((l) => ix.nodes.get(l.toNodeId)!).reverse(), box, splitter];

  const submit = async () => {
    try {
      await feed.mutateAsync(draft);
      toast.success(`${splitter.name} is fed from ${box.name} · ${core || `Out ${link.fromPort}`}`);
      onDone(splitter.id);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Feed ${splitter.name} from this core`}
      subtitle={
        <span className="num inline-flex items-center gap-1.5">
          <ColorDot color={link.coreColor} /> {box.name} · Out {link.fromPort} {core}
        </span>
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {blocked ? 'Close' : 'Cancel'}
          </Button>
          {!blocked && (
            <Button onClick={submit} loading={feed.isPending}>
              Turn core &amp; connect
            </Button>
          )}
        </>
      }
    >
      {'error' in plan ? (
        <p className="text-sm text-strong">{plan.error}</p>
      ) : (
        <div className="space-y-4 text-sm">
          <p className="text-muted-strong">
            This core is drawn going out of <span className="num">{box.name}</span>. To feed a splitter here, the light has to come in on it, so its direction is reversed:
          </p>
          <div className="num flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2.5 font-medium text-strong">
            {path.map((n, i) => (
              <span key={`${n.id}:${i}`} className="inline-flex items-center gap-2">
                {i > 0 && <ArrowRight className="size-4 text-muted" />}
                {n.name}
              </span>
            ))}
          </div>
          <p className="text-muted">
            Nothing feeds this core at <span className="num text-strong">{plan.end.name}</span> yet. Afterwards, connect a splitter output or an incoming core to{' '}
            <span className="num text-strong">In {plan.endPos}</span> there. Cable ID, colors, marks and map route are kept, and Undo puts everything back.
          </p>
        </div>
      )}
    </Modal>
  );
}
