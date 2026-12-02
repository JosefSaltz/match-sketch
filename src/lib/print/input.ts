import { targetsText } from '../brief/tally';
import { depthMapFor } from '../geometry/depth-map';
import { formatMatchDate } from '../matches/format';
import { shareUrl, type Share } from '../model/share';
import { effectiveStageNumber, type SketchRecord } from '../store/records';
import type { SketchPrintInput } from './layout';
import type { Orientation } from './page';

/** What printing needs to know about the sketch's match, if it has one. */
export type PrintMatch = {
	name: string;
	date: string;
	order: string[];
	/** The match's link, for stages printed with its QR code. */
	share?: Share | null;
};

/** Everything `layoutSketch` needs for one sketch. */
export function printInput(
	sketch: SketchRecord,
	match: PrintMatch | null,
	opts: { orientation: Orientation; mode: SketchPrintInput['mode'] },
	link: string | null = null
): SketchPrintInput {
	const brief = sketch.document.brief;
	return {
		title: brief.stageName.trim() || 'Untitled stage',
		stageNumber: effectiveStageNumber(sketch, match?.order ?? null),
		matchName: match?.name ?? brief.matchName.trim(),
		date: match?.date ? formatMatchDate(match.date) : '',
		brief,
		targets: targetsText(sketch.document),
		canvas: { widthFt: sketch.widthFt, depthFt: sketch.depthFt },
		depth: depthMapFor(sketch.document.scaleBreaks, sketch.depthFt),
		unit: sketch.unit,
		orientation: opts.orientation,
		mode: opts.mode,
		link
	};
}

/**
 * The link a stage's printout points to (spec §7.11): the stage's own if it is shared, else its
 * shared match's, opened at the stage; null when neither is shared.
 */
export function stageLink(
	origin: string,
	sketch: Pick<SketchRecord, 'id' | 'share'>,
	match: { share?: Share | null } | null
): string | null {
	if (sketch.share?.on) return shareUrl(origin, sketch.share.id);
	if (match?.share?.on) return shareUrl(origin, match.share.id, sketch.id);
	return null;
}
