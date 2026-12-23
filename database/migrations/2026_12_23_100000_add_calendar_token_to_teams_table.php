<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('teams', function (Blueprint $table) {
            // What the address of its calendar ends in while it has one:
            // a phone's calendar reads the team's matches from it without
            // signing in. Null until its captain turns the calendar on, as
            // all are so far.
            $table->string('calendar_token', 32)->nullable()->unique();
        });
    }

    public function down(): void
    {
        Schema::table('teams', function (Blueprint $table) {
            $table->dropUnique(['calendar_token']);
        });

        Schema::table('teams', function (Blueprint $table) {
            $table->dropColumn('calendar_token');
        });
    }
};
