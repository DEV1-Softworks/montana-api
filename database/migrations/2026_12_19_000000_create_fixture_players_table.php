<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // What a player did in a match, when someone noted it: nobody has
        // to. Only players with something to their name have a row.
        Schema::create('fixture_players', function (Blueprint $table) {
            $table->id();
            $table->foreignId('fixture_id')->constrained()->cascadeOnDelete();
            // The side they played on: it stays theirs after they leave the team.
            $table->foreignId('team_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            // Goals or points, as the tournament's sport counts.
            $table->unsignedTinyInteger('scores')->default(0);
            // Two of them send the player off.
            $table->unsignedTinyInteger('yellow_cards')->default(0);
            // Shown on its own, not after a second yellow one.
            $table->boolean('red_card')->default(false);
            $table->timestamps();

            $table->unique(['fixture_id', 'team_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('fixture_players');
    }
};
