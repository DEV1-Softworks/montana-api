<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * A match can be postponed without a new day yet. It keeps the day it
     * had, to tell its teams when it was going to be played.
     */
    public function up(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            $table->timestamp('postponed_at')->nullable()->after('moved_from_field');
        });
    }

    public function down(): void
    {
        Schema::table('fixtures', function (Blueprint $table) {
            $table->dropColumn('postponed_at');
        });
    }
};
