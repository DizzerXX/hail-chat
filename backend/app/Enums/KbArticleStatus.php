<?php

namespace App\Enums;

enum KbArticleStatus: string
{
    case Draft = 'draft';
    case InReview = 'in_review';
    case NeedsUpdate = 'needs_update';
    case Approved = 'approved';
}
