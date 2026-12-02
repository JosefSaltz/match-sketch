import { getEntry, type CatalogEntry } from '../catalog/index';
import { snapPoint } from '../geometry/snap';
import { normalizeDegrees } from '../geometry/transform';
import type { CanvasSize, Point } from '../geometry/types';
import type { Anchor, SketchDocument, SketchObject } from '../model/sketch';
import { nextLabel } from './labels';
import { pruneMarks } from './walkthrough';

export const MIN_SIZE_FT = 0.5;
const MAX_COUNT = 99;
const MAX_LABEL = 24;

export type ObjectPatch = Partial<
	Pick<SketchObject, 'x' | 'y' | 'rotation' | 'label' | 'count' | 'widthFt' | 'depthFt'>
>;

export function clampInside(p: Point, canvas: CanvasSize): Point {
	return {
		x: Math.min(canvas.widthFt, Math.max(0, p.x)),
		y: Math.min(canvas.depthFt, Math.max(0, p.y))
	};
}

function topZ(objects: SketchObject[]): number {
	return objects.length ? Math.max(...objects.map((o) => o.z)) + 1 : 0;
}

export function addObject(
	doc: SketchDocument,
	entry: CatalogEntry,
	at: Point,
	canvas: CanvasSize,
	step: number | null
): { doc: SketchDocument; id: string } {
	const { x, y } = clampInside(snapPoint(at, step), canvas);
	const id = crypto.randomUUID();
	const obj: SketchObject = { id, symbolId: entry.id, x, y, rotation: 0, z: topZ(doc.objects) };
	if (entry.countable) obj.count = 1;
	if (entry.kind === 'footprint') {
		obj.widthFt = entry.footprint.widthFt;
		obj.depthFt = entry.footprint.depthFt;
	}
	const label = nextLabel(doc.objects, entry);
	if (label !== undefined) obj.label = label;
	return { doc: { ...doc, objects: [...doc.objects, obj] }, id };
}

/**
 * Moves objects, text labels, and the free (point) ends of selected lines by one shared delta,
 * stopped at the bay edge so the group keeps its shape. Ends attached to objects stay attached.
 */
export function moveItems(
	doc: SketchDocument,
	ids: string[],
	delta: Point,
	canvas: CanvasSize
): SketchDocument {
	const selected = new Set(ids);
	const points: Point[] = doc.objects.filter((o) => selected.has(o.id));
	for (const a of doc.annotations) {
		if (!selected.has(a.id)) continue;
		if (a.type === 'text') points.push(a);
		else for (const end of [a.from, a.to]) if (end.kind === 'point') points.push(end);
	}
	if (points.length) {
		const xs = points.map((p) => p.x);
		const ys = points.map((p) => p.y);
		const clampDelta = (d: number, lo: number, hi: number) =>
			lo <= hi ? Math.min(hi, Math.max(lo, d)) : d;
		delta = {
			x: clampDelta(delta.x, -Math.min(...xs), canvas.widthFt - Math.max(...xs)),
			y: clampDelta(delta.y, -Math.min(...ys), canvas.depthFt - Math.max(...ys))
		};
	}
	const shift = (p: Point) => clampInside({ x: p.x + delta.x, y: p.y + delta.y }, canvas);
	const shiftEnd = (end: Anchor): Anchor =>
		end.kind === 'point' ? { kind: 'point', ...shift(end) } : end;
	return {
		...doc,
		objects: doc.objects.map((o) => (selected.has(o.id) ? { ...o, ...shift(o) } : o)),
		annotations: doc.annotations.map((a) => {
			if (!selected.has(a.id)) return a;
			if (a.type === 'text') return { ...a, ...shift(a) };
			return { ...a, from: shiftEnd(a.from), to: shiftEnd(a.to) };
		})
	};
}

export function setObjectProps(
	doc: SketchDocument,
	id: string,
	patch: ObjectPatch,
	canvas: CanvasSize
): SketchDocument {
	return {
		...doc,
		objects: doc.objects.map((o) => {
			if (o.id !== id) return o;
			const next: SketchObject = { ...o, ...patch };
			if (patch.rotation !== undefined) next.rotation = normalizeDegrees(patch.rotation);
			if (patch.count !== undefined) {
				next.count = Math.min(MAX_COUNT, Math.max(1, Math.round(patch.count)));
			}
			if (patch.widthFt !== undefined) next.widthFt = Math.max(MIN_SIZE_FT, patch.widthFt);
			if (patch.depthFt !== undefined) next.depthFt = Math.max(MIN_SIZE_FT, patch.depthFt);
			if (patch.label !== undefined) {
				const label = patch.label.trim().slice(0, MAX_LABEL);
				if (label) next.label = label;
				else delete next.label;
			}
			Object.assign(next, clampInside(next, canvas));
			return next;
		})
	};
}

/**
 * Deletes objects and annotations by id. A line attached to a deleted object keeps its end where
 * the object was, as a free point, so the MD's line survives (undo restores the attachment).
 */
export function deleteItems(doc: SketchDocument, ids: string[]): SketchDocument {
	const remove = new Set(ids);
	const gone = new Map(doc.objects.filter((o) => remove.has(o.id)).map((o) => [o.id, o]));
	const detach = (end: Anchor): Anchor => {
		const o = end.kind === 'object' ? gone.get(end.objectId) : undefined;
		return o ? { kind: 'point', x: o.x, y: o.y } : end;
	};
	// Walkthrough marks and arrows go with what they point at.
	return pruneMarks({
		...doc,
		objects: doc.objects.filter((o) => !remove.has(o.id)),
		annotations: doc.annotations
			.filter((a) => !remove.has(a.id))
			.map((a) => (a.type === 'text' ? a : { ...a, from: detach(a.from), to: detach(a.to) }))
	});
}

export function duplicateObjects(
	doc: SketchDocument,
	ids: string[],
	offset: Point,
	canvas: CanvasSize
): { doc: SketchDocument; ids: string[] } {
	const wanted = new Set(ids);
	const objects = [...doc.objects];
	const newIds: string[] = [];
	for (const source of doc.objects) {
		if (!wanted.has(source.id)) continue;
		const copy: SketchObject = {
			...source,
			id: crypto.randomUUID(),
			...clampInside({ x: source.x + offset.x, y: source.y + offset.y }, canvas),
			z: topZ(objects)
		};
		const entry = getEntry(source.symbolId);
		if (entry?.autoLabel) {
			const label = nextLabel(objects, entry);
			if (label !== undefined) copy.label = label;
		}
		objects.push(copy);
		newIds.push(copy.id);
	}
	return { doc: { ...doc, objects }, ids: newIds };
}

export function reorder(doc: SketchDocument, id: string, to: 'front' | 'back'): SketchDocument {
	if (!doc.objects.length) return doc;
	const zs = doc.objects.map((o) => o.z);
	const z = to === 'front' ? Math.max(...zs) + 1 : Math.min(...zs) - 1;
	return { ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, z } : o)) };
}
