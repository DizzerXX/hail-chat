<?php

namespace App\Http\Controllers\Api\V1\Agent;

use App\Enums\FaqStatus;
use App\Http\Controllers\Controller;
use App\Http\Resources\FaqResource;
use App\Models\Faq;
use App\Models\Inbox;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Validation\Rule;

class KnowledgeBaseController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $validated = $request->validate([
            'language' => ['sometimes', Rule::in(config('tdechat.languages'))],
            'search' => ['sometimes', 'nullable', 'string', 'max:200'],
            'category_id' => ['sometimes', 'integer'],
            'inbox_id' => ['sometimes', 'integer'],
        ]);

        $inbox = null;

        if (isset($validated['inbox_id'])) {
            abort_unless($this->canWorkInbox($request, $validated['inbox_id']), 403, 'Your team does not work this inbox.');
            $inbox = Inbox::find($validated['inbox_id']);
        }

        $search = $validated['search'] ?? null;

        $faqs = Faq::query()
            ->visibleTo($inbox)
            ->language($validated['language'] ?? config('tdechat.default_language'))
            ->when(isset($validated['category_id']), fn ($q) => $q->whereHas(
                'group',
                fn ($g) => $g->where('category_id', $validated['category_id']),
            ))
            ->when($search !== null && $search !== '', function ($q) use ($search) {
                $like = '%'.addcslashes($search, '\\%_').'%';

                $q->where(fn ($w) => $w
                    ->where('question', 'ilike', $like)
                    ->orWhere('answer', 'ilike', $like)
                    ->orWhereRaw('keywords::text ilike ?', [$like]));
            })
            ->with('group.category')
            ->orderByDesc('usage_count')
            ->orderBy('question')
            ->limit(50)
            ->get();

        return FaqResource::collection($faqs);
    }

    public function used(Request $request, Faq $faq): Response
    {
        $faq->load('group');

        $inboxId = $faq->group?->inbox_id;

        abort_unless(
            $faq->status === FaqStatus::Approved
                && ($inboxId === null || $this->canWorkInbox($request, $inboxId)),
            404,
        );

        $faq->increment('usage_count');

        return response()->noContent();
    }

    private function canWorkInbox(Request $request, int $inboxId): bool
    {
        $user = $request->user();

        if ($user->hasPermission('conversations.view_all')) {
            return true;
        }

        $agent = $user->agent;

        return $agent !== null && $agent->workableInboxIds()->contains($inboxId);
    }
}
