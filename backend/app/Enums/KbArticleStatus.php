<?php

namespace App\Enums;

enum KbArticleStatus: string
{
    case Draft = 'draft';
    case InReview = 'in_review';
    case NeedsUpdate = 'needs_update';
    case Approved = 'approved';

    /**
     * Statuses an admin may save a language version with, given its current
     * status (null for a version that does not exist yet). Keeping the
     * current status is always allowed.
     *
     * @return list<self>
     */
    public static function allowedFrom(?self $current): array
    {
        return match ($current) {
            null, self::Draft => [self::Draft, self::InReview],
            self::InReview => [self::InReview, self::NeedsUpdate, self::Approved],
            self::NeedsUpdate => [self::NeedsUpdate, self::InReview, self::Approved],
            self::Approved => [self::Approved, self::NeedsUpdate],
        };
    }
}
