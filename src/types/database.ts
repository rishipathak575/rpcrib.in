export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type CityZone = 'Noida' | 'Greater Noida' | 'Noida Extension';
export type AllowedVideoMimeType = 'video/mp4' | 'video/webm' | 'video/quicktime';

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          role: Database['public']['Enums']['user_role'];
          full_name: string | null;
          phone_number: string | null;
          phone_verified: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          role?: Database['public']['Enums']['user_role'];
          full_name?: string | null;
          phone_number?: string | null;
          phone_verified?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          role?: Database['public']['Enums']['user_role'];
          full_name?: string | null;
          phone_number?: string | null;
          phone_verified?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_id_fkey';
            columns: ['id'];
            isOneToOne: true;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      vendors: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          business_name: string;
          category: Database['public']['Enums']['vendor_category'];
          city_zone: CityZone;
          starting_price_inr: number;
          is_verified: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          business_name: string;
          category: Database['public']['Enums']['vendor_category'];
          city_zone: CityZone;
          starting_price_inr: number;
          is_verified?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          business_name?: string;
          category?: Database['public']['Enums']['vendor_category'];
          city_zone?: CityZone;
          starting_price_inr?: number;
          is_verified?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vendors_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      vendor_media: {
        Row: {
          id: string;
          vendor_id: string;
          object_key: string;
          playback_url: string | null;
          poster_url: string | null;
          content_type: AllowedVideoMimeType;
          file_size_bytes: number;
          duration_sec: number | null;
          aspect_ratio: string;
          event_date: string;
          event_location: string;
          verification_status: Database['public']['Enums']['media_status'];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          vendor_id: string;
          object_key: string;
          playback_url?: string | null;
          poster_url?: string | null;
          content_type: AllowedVideoMimeType;
          file_size_bytes: number;
          duration_sec?: number | null;
          aspect_ratio?: string;
          event_date: string;
          event_location: string;
          verification_status?: Database['public']['Enums']['media_status'];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          vendor_id?: string;
          object_key?: string;
          playback_url?: string | null;
          poster_url?: string | null;
          content_type?: AllowedVideoMimeType;
          file_size_bytes?: number;
          duration_sec?: number | null;
          aspect_ratio?: string;
          event_date?: string;
          event_location?: string;
          verification_status?: Database['public']['Enums']['media_status'];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'vendor_media_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
        ];
      };
      bookings: {
        Row: {
          id: string;
          vendor_id: string;
          user_id: string;
          event_date: string;
          city_zone: CityZone;
          venue_address: string;
          total_amount_inr: number;
          advance_paid_inr: number;
          guarantee_payout_inr: number;
          guarantee_triggered: boolean;
          replacement_vendor_id: string | null;
          final_payable_inr: number | null;
          status: Database['public']['Enums']['booking_status'];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          vendor_id: string;
          user_id: string;
          event_date: string;
          city_zone: CityZone;
          venue_address: string;
          total_amount_inr: number;
          advance_paid_inr?: number;
          guarantee_payout_inr: number;
          guarantee_triggered?: boolean;
          replacement_vendor_id?: string | null;
          final_payable_inr?: number | null;
          status?: Database['public']['Enums']['booking_status'];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          vendor_id?: string;
          user_id?: string;
          event_date?: string;
          city_zone?: CityZone;
          venue_address?: string;
          total_amount_inr?: number;
          advance_paid_inr?: number;
          guarantee_payout_inr?: number;
          guarantee_triggered?: boolean;
          replacement_vendor_id?: string | null;
          final_payable_inr?: number | null;
          status?: Database['public']['Enums']['booking_status'];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bookings_vendor_id_fkey';
            columns: ['vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bookings_replacement_vendor_id_fkey';
            columns: ['replacement_vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
        ];
      };
      cancellation_claims: {
        Row: {
          id: string;
          booking_id: string;
          original_vendor_id: string;
          replacement_vendor_id: string;
          triggered_by_user_id: string;
          final_payable_inr: number;
          admin_notes: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          booking_id: string;
          original_vendor_id: string;
          replacement_vendor_id: string;
          triggered_by_user_id: string;
          final_payable_inr: number;
          admin_notes: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          booking_id?: string;
          original_vendor_id?: string;
          replacement_vendor_id?: string;
          triggered_by_user_id?: string;
          final_payable_inr?: number;
          admin_notes?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'cancellation_claims_booking_id_fkey';
            columns: ['booking_id'];
            isOneToOne: true;
            referencedRelation: 'bookings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cancellation_claims_original_vendor_id_fkey';
            columns: ['original_vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cancellation_claims_replacement_vendor_id_fkey';
            columns: ['replacement_vendor_id'];
            isOneToOne: false;
            referencedRelation: 'vendors';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cancellation_claims_triggered_by_user_id_fkey';
            columns: ['triggered_by_user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_rpcrib_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
    };
    Enums: {
      user_role: 'customer' | 'vendor' | 'admin';
      vendor_category:
        | 'Live Music'
        | 'Workshops'
        | 'Food & Pop-ups'
        | 'Comedy'
        | 'Wellness';
      booking_status:
        | 'pending'
        | 'confirmed'
        | 'cancelled'
        | 'completed'
        | 'replaced_half_price';
      media_status: 'processing' | 'verified_raw' | 'rejected';
    };
    CompositeTypes: Record<string, never>;
  };
}
