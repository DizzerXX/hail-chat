<?php

namespace App\Enums;

enum FaqStatus: string
{
    case Draft = 'draft';
    case InReview = 'in_review';
    case NeedsUpdate = 'needs_update';
    case Approved = 'approved';
}
