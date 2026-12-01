<?php

namespace App\Exceptions;

use RuntimeException;

/** A KB translation job failed for a known, user-facing reason (safe to show in the admin UI). */
class KbTranslationRejected extends RuntimeException
{
}
