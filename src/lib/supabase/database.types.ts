// Tipos del esquema (supabase/migrations). Mantener a mano en sincronía o
// regenerar con: npx supabase gen types typescript --project-id <ref> > este archivo

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type ProfileRow = {
  id: string;
  display_name: string;
  created_at: string;
};

export type RoomRow = {
  id: string;
  code: string;
  host_id: string;
  format: string;
  settings: Json;
  rules_note: string;
  status: "lobby" | "playing" | "finished";
  last_seq: number;
  created_at: string;
};

export type SeatRow = {
  room_id: string;
  user_id: string;
  seat_index: number;
  team_index: number | null;
  joined_at: string;
};

export type GameEventRow = {
  id: number;
  room_id: string;
  seq: number;
  user_id: string | null;
  type: string;
  payload: Json;
  created_at: string;
};

export type RoomPreviewRow = {
  room_id: string;
  code: string;
  format: string;
  status: RoomRow["status"];
  host_name: string;
  player_count: number;
  is_member: boolean;
};

export type SpectatorRow = {
  room_id: string;
  user_id: string;
  joined_at: string;
};

export type ScryfallCacheRow = {
  id: string;
  data: Json;
  fetched_at: string;
};

export type DeckRow = {
  room_id: string;
  user_id: string;
  name: string;
  format: string;
  source: "moxfield" | "list";
  source_ref: string;
  cards: Json;
  updated_at: string;
};

export type UserDeckRow = {
  id: string;
  user_id: string;
  name: string;
  format: string;
  source: "moxfield" | "list";
  source_ref: string;
  command_label: string;
  cards: Json;
  created_at: string;
  updated_at: string;
};

export type RoomCardRow = {
  id: string;
  room_id: string;
  owner_id: string;
  scryfall_id: string;
  origin: "main" | "sideboard" | "commander" | "companion";
  zone: "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "sideboard";
  position: number;
  face_down: boolean;
  /** Quién la controla en el campo si no es su dueño. */
  controller_id: string | null;
};

export type RoomMessageRow = {
  id: number;
  room_id: string;
  user_id: string | null;
  body: string;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: never;
        Update: { display_name?: string };
        Relationships: [];
      };
      rooms: {
        Row: RoomRow;
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "rooms_host_id_fkey";
            columns: ["host_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      seats: {
        Row: SeatRow;
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "seats_room_id_fkey";
            columns: ["room_id"];
            isOneToOne: false;
            referencedRelation: "rooms";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "seats_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      game_events: {
        Row: GameEventRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      room_spectators: {
        Row: SpectatorRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      room_messages: {
        Row: RoomMessageRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      scryfall_cache: {
        Row: ScryfallCacheRow;
        /** Solo con la service role key (servidor). */
        Insert: { id: string; data: Json; fetched_at?: string };
        Update: { data?: Json; fetched_at?: string };
        Relationships: [];
      };
      decks: {
        Row: DeckRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      room_cards: {
        Row: RoomCardRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      user_decks: {
        Row: UserDeckRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      is_room_member: { Args: { p_room: string }; Returns: boolean };
      room_preview: { Args: { p_code: string }; Returns: RoomPreviewRow[] };
      create_room: {
        Args: { p_format: string; p_settings: Json; p_rules_note?: string };
        Returns: RoomRow;
      };
      join_room: { Args: { p_code: string }; Returns: string };
      spectate_room: { Args: { p_code: string }; Returns: string };
      stop_spectating: { Args: { p_room: string }; Returns: undefined };
      watch_room: { Args: { p_room: string }; Returns: undefined };
      leave_room: { Args: { p_room: string }; Returns: undefined };
      kick_from_room: { Args: { p_room: string; p_user: string }; Returns: undefined };
      readmit_to_room: { Args: { p_room: string; p_user: string }; Returns: undefined };
      move_seat: { Args: { p_room: string; p_user: string; p_seat_index: number }; Returns: undefined };
      configure_room: {
        Args: { p_room: string; p_format: string; p_settings: Json; p_rules_note: string };
        Returns: undefined;
      };
      start_game: { Args: { p_room: string }; Returns: undefined };
      return_to_lobby: { Args: { p_room: string }; Returns: undefined };
      append_event: {
        Args: { p_room: string; p_type: string; p_payload: Json };
        Returns: GameEventRow;
      };
      // Fase 2: devuelven {events: GameEventRow[], cards?: {id, scryfallId}[]}.
      save_deck: {
        Args: {
          p_room: string;
          p_name: string;
          p_format: string;
          p_source: string;
          p_source_ref: string;
          p_cards: Json;
        };
        Returns: Json;
      };
      save_user_deck: {
        Args: {
          p_name: string;
          p_format: string;
          p_source: string;
          p_source_ref: string;
          p_command_label: string;
          p_cards: Json;
        };
        Returns: string;
      };
      update_user_deck: {
        Args: {
          p_id: string;
          p_name?: string | null;
          p_format?: string | null;
          p_source?: string | null;
          p_source_ref?: string | null;
          p_command_label?: string | null;
          p_cards?: Json | null;
        };
        Returns: string;
      };
      delete_user_deck: { Args: { p_id: string }; Returns: undefined };
      reload_deck: { Args: { p_room: string }; Returns: Json };
      draw_cards: { Args: { p_room: string; p_count: number }; Returns: Json };
      shuffle_library: { Args: { p_room: string }; Returns: Json };
      peek_library: { Args: { p_room: string; p_count: number; p_candle?: boolean }; Returns: Json };
      mill_library: {
        Args: {
          p_room: string;
          p_count: number;
          p_to?: "graveyard" | "exile";
          p_mode?: "half_up" | "half_down" | "all" | null;
          p_face_down?: boolean;
        };
        Returns: Json;
      };
      reveal_library: { Args: { p_room: string; p_count: number }; Returns: Json };
      arrange_library: { Args: { p_room: string; p_top: string[]; p_bottom: string[] }; Returns: Json };
      send_chat_message: { Args: { p_room: string; p_body: string }; Returns: RoomMessageRow };
      move_card: { Args: { p_room: string; p_card: string; p_to: string; p_face_down?: boolean }; Returns: Json };
      flip_card: { Args: { p_room: string; p_card: string; p_face_down: boolean }; Returns: Json };
      mulligan: { Args: { p_room: string; p_draw: number }; Returns: Json };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
