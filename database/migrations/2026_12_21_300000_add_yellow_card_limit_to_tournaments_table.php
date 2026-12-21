<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * How many yellow cards suspend a player for a match. Null when they
     * never do, and in the sports without cards.
     */
    public function up(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            $table->unsignedTinyInteger('yellow_card_limit')->nullable()->after('format');
        });

        // App\Enums\Sport: 1, soccer, the only one with cards. The ones
        // there already go by what new ones start with.
        DB::table('tournaments')->where('sport', 1)->update(['yellow_card_limit' => 5]);
    }

    public function down(): void
    {
        Schema::table('tournaments', function (Blueprint $table) {
            $table->dropColumn('yellow_card_limit');
        });
    }
};
