<?php

namespace App\Notifications;

use Illuminate\Notifications\Notification;

class ChatMessageNotification extends Notification
{
    public function __construct(public int $conversationId, public string $from = '', public bool $test = false) {}

    public function via(object $notifiable): array
    {
        return ['database'];
    }

    public function toDatabase(object $notifiable): array
    {
        return ['type' => 'chat.message', 'title' => $this->from !== '' ? 'New message from '.$this->from : 'New InternMatch message',
            'body' => 'Open the chat to read it.', 'conversation_id' => $this->conversationId];
    }
}
