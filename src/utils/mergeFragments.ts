import type {
  ExtractedFragment,
  PhotoSubmission,
  QuestionNumber,
} from '../types/grading.ts';

export interface QuestionAggregation {
  questionNumber: QuestionNumber;
  fragments: ExtractedFragment[];
  combinedOcrText: string;
  sourcePhotoIds: string[];
  hasUnreadableFragment: boolean;
  conflictDetected: boolean;
  conflictPhotoIds: string[];
}

export function aggregateFragmentsByQuestion(
  photos: PhotoSubmission[]
): Record<QuestionNumber, QuestionAggregation> & {
  unrecognizedFragments: ExtractedFragment[];
} {
  const buckets: Record<QuestionNumber, ExtractedFragment[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
  };
  const unrecognizedFragments: ExtractedFragment[] = [];

  for (const photo of photos) {
    for (const frag of photo.fragments) {
      if (
        frag.questionNumber === 1 ||
        frag.questionNumber === 2 ||
        frag.questionNumber === 3 ||
        frag.questionNumber === 4 ||
        frag.questionNumber === 5
      ) {
        buckets[frag.questionNumber].push(frag);
      } else {
        unrecognizedFragments.push(frag);
      }
    }
  }

  const result = {
    unrecognizedFragments,
  } as Record<QuestionNumber, QuestionAggregation> & {
    unrecognizedFragments: ExtractedFragment[];
  };

  for (const qNum of [1, 2, 3, 4, 5] as QuestionNumber[]) {
    const frags = buckets[qNum];
    const sourcePhotoIds = Array.from(new Set(frags.map((f) => f.photoId)));
    const hasUnreadableFragment = frags.some((f) => f.unreadable);

    // Detect conflict: multiple distinct photos with non-continuation answers for the same question
    let conflictDetected = false;
    const conflictPhotoIds: string[] = [];

    if (sourcePhotoIds.length > 1) {
      const nonContinuationPhotos = frags
        .filter((f) => !f.isContinuation)
        .map((f) => f.photoId);
      const uniqueNonContPhotos = Array.from(new Set(nonContinuationPhotos));

      if (uniqueNonContPhotos.length > 1) {
        conflictDetected = true;
        conflictPhotoIds.push(...sourcePhotoIds);
      }
    }

    const combinedOcrText = frags
      .map((f, index) => {
        const prefix =
          index === 0
            ? `[${f.photoFileName}]`
            : f.isContinuation
              ? `[Lanjutan dari ${f.photoFileName}]`
              : `[${f.photoFileName}]`;
        return `${prefix}\n${f.ocrText}`;
      })
      .join('\n\n')
      .trim();

    result[qNum] = {
      questionNumber: qNum,
      fragments: frags,
      combinedOcrText,
      sourcePhotoIds,
      hasUnreadableFragment,
      conflictDetected,
      conflictPhotoIds,
    };
  }

  return result;
}
