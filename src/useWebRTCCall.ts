import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type SignalRow = {
  id: string;
  sender_id: string;
  conversation_id: string;
  event_type: 'offer' | 'answer' | 'ice' | 'hangup' | 'reject';
  payload: Record<string, any>;
  created_at: string;
};

export type CallStatus = 'idle' | 'calling' | 'incoming' | 'connecting' | 'connected' | 'ended';

export function useWebRTCCall(
  client: SupabaseClient | null,
  userId: string | undefined,
  conversationId: string | undefined,
  recipientId: string | undefined,
) {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [videoEnabled, setVideoEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [callerId, setCallerId] = useState<string | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const remoteRef = useRef<MediaStream | null>(null);
  const pendingOfferRef = useRef<SignalRow | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const cursorRef = useRef(new Date(Date.now() - 3000).toISOString());
  const busyRef = useRef(false);
  const statusRef = useRef<CallStatus>(status);
  useEffect(() => { statusRef.current = status; }, [status]);

  const sendSignal = useCallback(async (event_type: SignalRow['event_type'], payload: Record<string, any> = {}) => {
    if (!client || !userId || !conversationId || !recipientId) return;
    const { error } = await client.from('call_signals').insert({
      conversation_id: conversationId,
      sender_id: userId,
      recipient_id: recipientId,
      event_type,
      payload,
    });
    if (error) console.error('ZENX call signal:', error.message);
  }, [client, userId, conversationId, recipientId]);

  const stopMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    localRef.current?.getTracks().forEach(track => track.stop());
    remoteRef.current?.getTracks().forEach(track => track.stop());
    localRef.current = null;
    remoteRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCameraOff(false);
    pendingIceRef.current = [];
    pendingOfferRef.current = null;
    busyRef.current = false;
  }, []);

  const makePeer = useCallback((stream: MediaStream) => {
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] });
    peerRef.current = peer;
    stream.getTracks().forEach(track => peer.addTrack(track, stream));
    peer.ontrack = event => {
      const incoming = event.streams[0];
      if (incoming) { remoteRef.current = incoming; setRemoteStream(incoming); }
    };
    peer.onicecandidate = event => {
      if (event.candidate) void sendSignal('ice', { candidate: event.candidate.toJSON() });
    };
    let disconnectTimer: number | null = null;
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') {
        if (disconnectTimer !== null) window.clearTimeout(disconnectTimer);
        disconnectTimer = null;
        setStatus('connected');
      } else if (peer.connectionState === 'disconnected') {
        setStatus('connecting');
        if (disconnectTimer === null) {
          disconnectTimer = window.setTimeout(() => {
            if (peer.connectionState === 'disconnected') {
              stopMedia();
              setStatus('ended');
            }
          }, 8000);
        }
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'closed') {
        if (disconnectTimer !== null) window.clearTimeout(disconnectTimer);
        disconnectTimer = null;
        setStatus('ended');
      }
    };
    return peer;
  }, [sendSignal]);

  const startCall = useCallback(async (withVideo: boolean) => {
    if (!client || !userId || !conversationId || !recipientId || busyRef.current || statusRef.current !== 'idle') return;
    if (!navigator.mediaDevices?.getUserMedia) { setStatus('ended'); return; }
    busyRef.current = true;
    try {
      setVideoEnabled(withVideo);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo ? { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } } : false });
      localRef.current = stream; setLocalStream(stream);
      const peer = makePeer(stream);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await sendSignal('offer', { sdp: offer, video: withVideo });
      setCallerId(userId);
      setStatus('calling');
    } catch (error) {
      console.error(error);
      stopMedia();
      setStatus('ended');
    }
    busyRef.current = false;
  }, [client, userId, conversationId, recipientId, makePeer, sendSignal, stopMedia]);

  const acceptCall = useCallback(async () => {
    const offerRow = pendingOfferRef.current;
    if (!offerRow || !navigator.mediaDevices?.getUserMedia || busyRef.current) return;
    busyRef.current = true;
    try {
      const withVideo = Boolean(offerRow.payload.video);
      setVideoEnabled(withVideo);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo ? { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } } : false });
      localRef.current = stream; setLocalStream(stream);
      const peer = makePeer(stream);
      await peer.setRemoteDescription(new RTCSessionDescription(offerRow.payload.sdp));
      for (const candidate of pendingIceRef.current) await peer.addIceCandidate(new RTCIceCandidate(candidate));
      pendingIceRef.current = [];
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      await sendSignal('answer', { sdp: answer });
      setCallerId(offerRow.sender_id);
      setStatus('connecting');
    } catch (error) {
      console.error(error);
      stopMedia();
      setStatus('ended');
    }
    busyRef.current = false;
  }, [makePeer, sendSignal, stopMedia]);

  const endCall = useCallback(async (reject = false) => {
    if (status !== 'idle') await sendSignal(reject ? 'reject' : 'hangup');
    stopMedia();
    setCallerId(null);
    setStatus('idle');
  }, [status, sendSignal, stopMedia]);

  useEffect(() => {
    if (!client || !userId || !conversationId || !recipientId) return;
    let active = true;
    const seen = new Set<string>();
    let signalQueue = Promise.resolve();

    const processSignal = async (raw: SignalRow) => {
      if (!active || raw.conversation_id !== conversationId || seen.has(raw.id)) return;
      seen.add(raw.id);
      if (raw.event_type === 'offer' && statusRef.current === 'idle') {
        pendingOfferRef.current = raw;
        setCallerId(raw.sender_id);
        setVideoEnabled(Boolean(raw.payload.video));
        setStatus('incoming');
      } else if (raw.event_type === 'answer' && peerRef.current && !peerRef.current.remoteDescription) {
        await peerRef.current.setRemoteDescription(new RTCSessionDescription(raw.payload.sdp));
        for (const candidate of pendingIceRef.current) await peerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        pendingIceRef.current = [];
        setStatus('connecting');
      } else if (raw.event_type === 'ice' && raw.payload.candidate) {
        if (peerRef.current?.remoteDescription) await peerRef.current.addIceCandidate(new RTCIceCandidate(raw.payload.candidate));
        else pendingIceRef.current.push(raw.payload.candidate);
      } else if (raw.event_type === 'hangup' || raw.event_type === 'reject') {
        stopMedia();
        setCallerId(null);
        setStatus('ended');
      }
      await client.from('call_signals').delete().eq('id', raw.id);
    };

    void client.from('call_signals').delete()
      .eq('recipient_id', userId)
      .eq('conversation_id', conversationId)
      .lt('created_at', new Date(Date.now() - 120000).toISOString());

    const channel = client.channel(`zenx-call-${conversationId}-${userId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'call_signals',
        filter: `recipient_id=eq.${userId}`,
      }, payload => {
        const row = payload.new as SignalRow;
        signalQueue = signalQueue.then(() => processSignal(row)).catch(error => console.error('ZENX call signal:', error));
      })
      .subscribe();

    void client.from('call_signals')
      .select('id,sender_id,conversation_id,event_type,payload,created_at')
      .eq('conversation_id', conversationId)
      .eq('recipient_id', userId)
      .gt('created_at', new Date(Date.now() - 30000).toISOString())
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (error || !data) return;
        for (const row of data as SignalRow[]) {
          signalQueue = signalQueue.then(() => processSignal(row)).catch(error => console.error('ZENX call signal:', error));
        }
      });

    return () => {
      active = false;
      void client.removeChannel(channel);
      stopMedia();
      setStatus('idle');
    };
  }, [client, userId, conversationId, recipientId, stopMedia]);

  const toggleMute = useCallback(() => {
    const track = localRef.current?.getAudioTracks()[0];
    if (track) { track.enabled = !track.enabled; setMuted(!track.enabled); }
  }, []);
  const toggleCamera = useCallback(() => {
    const track = localRef.current?.getVideoTracks()[0];
    if (track) { track.enabled = !track.enabled; setCameraOff(!track.enabled); }
  }, []);

  return { status, videoEnabled, muted, cameraOff, localStream, remoteStream, callerId, startCall, acceptCall, endCall, toggleMute, toggleCamera };
}
