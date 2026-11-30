<?php

namespace App\Http\Controllers\Api\V1\Public;

use App\Http\Controllers\Controller;
use App\Http\Resources\KbArticleResource;
use App\Models\Inbox;
use App\Services\Kb\KbAccessKeyResolver;
use App\Services\Kb\PublicKbService;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class KbArticleController extends Controller
{
    public function index(Request $request, Inbox $inbox, PublicKbService $articles, KbAccessKeyResolver $keys): AnonymousResourceCollection
    {
        abort_unless($inbox->is_active, 404);

        $includeAgentsOnly = $keys->resolve($request) !== null;

        return KbArticleResource::collection($articles->list($inbox, $request->query('language'), $includeAgentsOnly));
    }
}
